"""Fail-closed policy for a manual tooling-image release. No registry credentials."""
import http.client
import json
import os
from pathlib import Path
import re
import subprocess
import sys

REPOSITORY = 'FloraSync/leaflet-geokit'
ROLES = ('ci', 'devcontainer', 'publisher')
SHA = r'[a-f0-9]{40}'
NUMBER = r'(?:0|[1-9][0-9]*)'
VERSION = rf'v{NUMBER}\.{NUMBER}\.{NUMBER}'
NAMESPACE = r'[a-z0-9]{2,30}'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def destinations(env):
    repos = [env.get(f'DOCKERHUB_{role.upper()}_REPOSITORY', '') for role in ROLES]
    for repo in repos:
        require(len(repo) <= 255 and re.fullmatch(rf'{NAMESPACE}/[a-z0-9]+(?:[._-][a-z0-9]+)*', repo),
                'configure three Docker Hub namespace/repository names (no host, tag or digest)')
    namespaces = {repo.split('/')[0] for repo in repos}
    require(len(set(repos)) == len(ROLES) and len(namespaces) == 1 and 'library' not in namespaces,
            'use three distinct dedicated repositories in one non-official namespace')
    return dict(zip(ROLES, repos))


def release(env, package, head, api):
    sha, tag, run_id = (env[k] for k in ('CANDIDATE_SHA', 'VERSION_TAG', 'CANDIDATE_RUN_ID'))
    require(env['GITHUB_EVENT_NAME'] == 'workflow_dispatch' and env['GITHUB_REF'] == 'refs/heads/main'
            and env['GITHUB_REF_PROTECTED'] == 'true' and env['GITHUB_REPOSITORY'] == REPOSITORY,
            'dispatch from protected main in the upstream repository only')
    actor = env['GITHUB_ACTOR']
    require(env['GITHUB_RUN_ATTEMPT'] == '1'
            and re.fullmatch(r'[a-zA-Z0-9-]{1,39}', actor), 'start a new maintainer dispatch')
    require(re.fullmatch(SHA, sha) and sha == env['GITHUB_SHA'] == head, 'expected full checked-out dispatch SHA')
    require(re.fullmatch(VERSION, tag) and len(tag) <= 128 and package['version'] == tag[1:]
            and package['name'] == '@florasync/leaflet-geokit', 'expected exact stable package version tag')
    require(re.fullmatch(r'[1-9][0-9]{0,18}', run_id), 'invalid candidate run ID')
    require(env['WRITE_REQUESTED'] in ('true', 'false'), 'explicit boolean required')
    user = env.get('DOCKERHUB_USERNAME', '')
    require(re.fullmatch(NAMESPACE, user), 'configure the Docker Hub login identity')
    repos = destinations(env)

    require(api(f'collaborators/{actor}/permission')['role_name'] in ('admin', 'maintain'),
            'repository maintain/admin role required')
    commit = {'type': 'commit', 'sha': sha}
    def points_to_commit(obj):
        return all(obj.get(k) == v for k, v in commit.items())
    require(points_to_commit(api('git/ref/heads/main')['object']), 'main moved; stop')
    obj = api(f'git/ref/tags/{tag}')['object']
    if obj['type'] == 'tag' and re.fullmatch(SHA, obj['sha']):
        obj = api('git/tags/' + obj['sha'])['object']
    require(points_to_commit(obj), 'release tag is not on the approved commit')
    run = api(f'actions/runs/{run_id}')
    expected = dict(id=int(run_id), head_sha=sha, event='push', head_branch='develop',
                    status='completed', conclusion='success', path='.github/workflows/release-candidate.yml')
    require(all(run.get(k) == v for k, v in expected.items()) and run['head_repository']['full_name'] == REPOSITORY,
            'not a successful upstream develop Release Candidate run for this SHA')
    jobs = api(f'actions/runs/{run_id}/jobs?filter=latest&per_page=100')
    require(len(jobs['jobs']) == jobs['total_count'], 'incomplete candidate job evidence')
    for name in ('Validate release candidate', 'Promote tested candidate to main'):
        require([j['conclusion'] for j in jobs['jobs'] if j['name'] == name] == ['success'],
                f'missing successful job: {name}')
    return '\n'.join([f'Release {tag} at {sha}; candidate {run_id}; login {user}',
                      *(f'- {role}: docker.io/{repo}:{tag}' for role, repo in repos.items())])


def protection(api):
    path = 'environments/dockerhub-release'
    config = api(path)
    require(any(r.get('type') == 'required_reviewers' and r.get('prevent_self_review') is True
                and r.get('reviewers') for r in config['protection_rules']), 'independent release reviewers required')
    require(config['deployment_branch_policy'] == {'protected_branches': False, 'custom_branch_policies': True},
            'select a main-only environment branch rule')
    rules = api(path + '/deployment-branch-policies')
    require(rules['total_count'] == len(rules['branch_policies']) == 1 and
            (rules['branch_policies'][0].get('type'), rules['branch_policies'][0]['name']) == ('branch', 'main'),
            'environment must allow only the main branch, not tags or wildcards')


def approved(api, run_id, actor):
    require(re.fullmatch(r'[1-9][0-9]{0,18}', run_id), 'invalid dispatch run ID')
    reviews = api(f'actions/runs/{run_id}/approvals')
    require(any(r['state'] == 'approved' and r['user']['login'].lower() != actor.lower()
                and any(e['name'] == 'dockerhub-release' for e in r['environments']) for r in reviews),
            'missing independent approval of this deployment')


def github(path):
    return json.loads(subprocess.check_output(['gh', 'api', '--hostname', 'github.com', f'repos/{REPOSITORY}/{path}']))


def hub(path):
    # Anonymous only, no redirects; only an actual tag 404 means absent.
    conn = http.client.HTTPSConnection('hub.docker.com', timeout=20)
    try:
        conn.request('GET', '/v2/namespaces/' + path, headers={'Accept': 'application/json'})
        response = conn.getresponse()
        return response.status, json.load(response) if response.status == 200 else None
    finally:
        conn.close()


def check_destination(repo, tag, get):
    namespace, name = repo.split('/')
    path = f'{namespace}/repositories/{name}'
    status, meta = get(path)
    require(status == 200 and meta['namespace'] == namespace and meta['name'] == name
            and meta['is_private'] is False and meta['repository_type'] == 'image',
            f'{repo}: exact public image repository must already exist')
    settings = meta.get('immutable_tags_settings', {})
    require(settings.get('enabled') is True and settings.get('rules') == ['.*'],
            f'{repo}: Hub must enforce the all-tags immutable rule .*')
    require(get(f'{path}/tags/{tag}')[0] == 404, f'{repo}:{tag}: tag exists or absence cannot be verified')


if __name__ == '__main__':
    if sys.argv[1:] == ['release']:
        head = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()
        print(release(os.environ, json.loads(Path('package.json').read_text()), head, github))
        if os.environ['WRITE_REQUESTED'] == 'true':
            protection(github)
    elif sys.argv[1:] == ['approval']:
        approved(github, os.environ['GITHUB_RUN_ID'], os.environ['GITHUB_ACTOR'])
    elif sys.argv[1:] == ['hub']:
        tag = os.environ['VERSION_TAG']
        require(re.fullmatch(VERSION, tag) and len(tag) <= 128, 'invalid version tag')
        for repo in destinations(os.environ).values():
            check_destination(repo, tag, hub)
    else:
        sys.exit('expected release or hub')
