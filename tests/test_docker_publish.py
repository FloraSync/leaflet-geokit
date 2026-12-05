"""Release policy tests. No GitHub or registry credentials, requests, or writes."""
import copy
import importlib.util
import json
import os
import subprocess
import tempfile
from pathlib import Path
import unittest
from unittest.mock import Mock

import yaml

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('policy', ROOT / 'docker/release_policy.py')
assert spec is not None and spec.loader is not None
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)

SHA = 'a' * 40
ENV = dict(GITHUB_EVENT_NAME='workflow_dispatch', GITHUB_REF='refs/heads/main',
           GITHUB_REF_PROTECTED='true', GITHUB_REPOSITORY='FloraSync/leaflet-geokit',
           GITHUB_SHA=SHA, GITHUB_ACTOR='reviewer',
           GITHUB_RUN_ATTEMPT='1', CANDIDATE_SHA=SHA, VERSION_TAG='v1.2.3',
           CANDIDATE_RUN_ID='123', WRITE_REQUESTED='false', DOCKERHUB_USERNAME='testbot',
           **{f'DOCKERHUB_{r.upper()}_REPOSITORY': f'fixture/{r}' for r in p.ROLES})
PACKAGE = {'name': '@florasync/leaflet-geokit', 'version': '1.2.3'}
RUN = dict(id=123, event='push', head_branch='develop', head_sha=SHA, status='completed',
           conclusion='success', path='.github/workflows/release-candidate.yml',
           head_repository={'full_name': ENV['GITHUB_REPOSITORY']})


def evidence():
    return {'collaborators/reviewer/permission': {'role_name': 'maintain'},
            'git/ref/heads/main': {'object': {'type': 'commit', 'sha': SHA}},
            'git/ref/tags/v1.2.3': {'object': {'type': 'commit', 'sha': SHA}},
            'actions/runs/123': copy.deepcopy(RUN),
            'actions/runs/123/jobs?filter=latest&per_page=100': {
                'total_count': 2, 'jobs': [dict(name=n, conclusion='success') for n in
                                          ('Validate release candidate', 'Promote tested candidate to main')]}}


class Policy(unittest.TestCase):
    def test_release_plan_for_each_role_and_annotated_tag(self):
        data = evidence()
        data['git/ref/tags/v1.2.3']['object'] = {'type': 'tag', 'sha': 'b' * 40}
        data['git/tags/' + 'b' * 40] = {'object': {'type': 'commit', 'sha': SHA}}
        plan = p.release(ENV, PACKAGE, SHA, data.__getitem__)
        for role in p.ROLES:
            self.assertIn(f'{role}: docker.io/fixture/{role}:v1.2.3', plan)
        self.assertNotIn('latest', plan)

    def test_invalid_inputs_before_api(self):
        for key, values in {
            'GITHUB_EVENT_NAME': ['push', 'pull_request', 'pull_request_target', 'workflow_run'],
            'GITHUB_REF': ['refs/heads/develop', 'refs/tags/v1.2.3'], 'GITHUB_REF_PROTECTED': ['false'],
            'GITHUB_REPOSITORY': ['other/leaflet-geokit'], 'GITHUB_RUN_ATTEMPT': ['2'],
            'GITHUB_ACTOR': ['-x;cmd', 'two/parts'], 'CANDIDATE_RUN_ID': ['0', ' 1', '１', '1?x'],
            'CANDIDATE_SHA': ['main', 'a'*39, 'A'*40, SHA+'\n', 'b'*40],
            'VERSION_TAG': ['latest', '1.2.3', 'v1.2', 'v01.2.3', 'v1.2.3\n', 'v1.2.3;exit', 'v1.2.4'],
            'DOCKERHUB_USERNAME': ['', '-bad'], 'WRITE_REQUESTED': ['', 'TRUE'],
            'DOCKERHUB_CI_REPOSITORY': ['', 'library/ci', 'elsewhere/ci', 'fixture/publisher', 'CI',
                                        'fixture/ci:latest', 'docker.io/fixture/ci', 'fixture/ci\n',
                                        'fixture/ci@sha256:1', 'fixture/ci;exit', 'fixture/../ci']
        }.items():
            for value in values:
                with self.subTest(key=key, value=value):
                    api = Mock()
                    with self.assertRaises(ValueError):
                        p.release({**ENV, key: value}, PACKAGE, SHA, api)
                    api.assert_not_called()

    def test_release_evidence_must_match(self):
        for field, bad in {'id': 999, 'conclusion': 'failure', 'status': 'in_progress', 'head_sha': 'b'*40,
                           'head_repository': {'full_name': 'other/repo'}, 'head_branch': 'main',
                           'event': 'pull_request', 'path': '.github/workflows/ci.yml'}.items():
            with self.subTest(field=field), self.assertRaises(ValueError):
                data = evidence(); data['actions/runs/123'][field] = bad
                p.release(ENV, PACKAGE, SHA, data.__getitem__)
        for key in ('git/ref/heads/main', 'git/ref/tags/v1.2.3', 'collaborators/reviewer/permission',
                    'actions/runs/123/jobs?filter=latest&per_page=100'):
            with self.subTest(key=key), self.assertRaises(ValueError):
                data = evidence()
                if key.startswith('git/'):
                    data[key]['object']['sha'] = 'b'*40
                elif key.startswith('collaborators'):
                    data[key]['role_name'] = 'write'
                else:
                    data[key]['jobs'][0]['conclusion'] = 'skipped'
                p.release(ENV, PACKAGE, SHA, data.__getitem__)

    def test_destinations_require_exact_public_immutable_repository_and_absent_tag(self):
        for role in p.ROLES:
            repo = dict(namespace='fixture', name=role, is_private=False, repository_type='image',
                        immutable_tags_settings={'enabled': True, 'rules': ['.*']})
            p.check_destination(f'fixture/{role}', 'v1.2.3', Mock(side_effect=[(200, repo), (404, None)]))
            for change in ({'namespace': 'other'}, {'is_private': True}, {'name': 'other'},
                           {'immutable_tags_settings': {}}, {'immutable_tags_settings': {'enabled': True, 'rules': ['old.*']}}):
                with self.subTest(role=role, change=change), self.assertRaises(ValueError):
                    p.check_destination(f'fixture/{role}', 'v1.2.3', Mock(return_value=(200, {**repo, **change})))
            for status in [200, 401, 403, 429, 500]:
                with self.subTest(status=status), self.assertRaises(ValueError):
                    p.check_destination(f'fixture/{role}', 'v1.2.3', Mock(side_effect=[(200, repo), (status, None)]))
            with self.assertRaises(ValueError):
                p.check_destination(f'fixture/{role}', 'v1.2.3', Mock(return_value=(404, None)))

    def test_environment_protection_and_actual_approval(self):
        rule = {'type': 'required_reviewers', 'prevent_self_review': True, 'reviewers': [{'type': 'Team'}]}
        policy = dict(custom_branch_policies=True, protected_branches=False)
        def config(reviewer=rule, branches=({'type': 'branch', 'name': 'main'},)):
            return Mock(side_effect=[dict(protection_rules=[reviewer], deployment_branch_policy=policy),
                                     dict(total_count=len(branches), branch_policies=branches)])
        p.protection(config())
        for broken in [config({}), config({**rule, 'reviewers': []}), config({**rule, 'prevent_self_review': False}),
                       config(branches=[dict(type='tag', name='main')]), config(branches=[dict(type='branch', name='*')])]:
            with self.assertRaises(ValueError):
                p.protection(broken)
        review = dict(state='approved', user={'login': 'maintainer'}, environments=[{'name': 'dockerhub-release'}])
        p.approved(Mock(return_value=[review]), '123', 'dispatcher')
        for change in [dict(state='rejected'), dict(user={'login': 'Dispatcher'}), dict(environments=[{'name': 'other'}])]:
            with self.assertRaises(ValueError):
                p.approved(Mock(return_value=[{**review, **change}]), '123', 'dispatcher')
        with self.assertRaises(ValueError):
            p.approved(Mock(return_value=[]), '123', 'dispatcher')

    def test_workflow_boundary(self):
        w = yaml.load((ROOT/'.github/workflows/docker-publish.yml').read_text(), Loader=yaml.BaseLoader)
        self.assertEqual(set(w['on']), {'workflow_dispatch'})
        self.assertEqual(w['on']['workflow_dispatch']['inputs']['publish']['default'], 'false')
        self.assertEqual(w['permissions'], {'actions': 'read', 'contents': 'read'})
        build, publish = (w['jobs'][k] for k in ('build', 'publish'))
        self.assertNotIn('environment', build)
        self.assertNotIn('secrets.', str(build))
        self.assertEqual(publish['environment'], 'dockerhub-release')
        self.assertEqual(publish['needs'], 'build')
        guard = "github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && github.ref_protected"
        self.assertEqual(publish['if'], 'inputs.publish && ' + guard)
        self.assertEqual(build['if'], guard.replace(" && github.ref ==", " && github.repository == 'FloraSync/leaflet-geokit' && github.ref =="))
        self.assertEqual(build['steps'][-1]['if'], 'inputs.publish')
        self.assertEqual(set(w['on']['workflow_dispatch']['inputs']),
                         {'version_tag', 'candidate_sha', 'candidate_run_id', 'publish'})
        self.assertEqual(str(w).count('secrets.'), 1)
        for step in build['steps'] + publish['steps']:
            self.assertNotIn('${{', step.get('run', ''))
            if step.get('uses', '').startswith('actions/checkout@'):
                self.assertEqual(step['with'], {'persist-credentials': 'false'})
            if 'uses' in step:
                self.assertRegex(step['uses'], r'@[0-9a-f]{40}$')
        order = [s['name'] for s in publish['steps']]
        self.assertLess(order.index('Recheck release and all destinations'), order.index('Login to Docker Hub'))
        self.assertLess(order.index('Verify and load smoked images'), order.index('Login to Docker Hub'))
        login = publish['steps'][order.index('Login to Docker Hub')]
        self.assertIn('--password-stdin', login['run'])
        self.assertEqual(login['env'], {'HUB_TOKEN': '${{ secrets.GEOKIT_DOCKERHUB_RELEASE_TOKEN }}'})


class Rehearsal(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.env = {**ENV, 'HOME': str(self.tmp), 'RUNNER_TEMP': str(self.tmp), 'TMPDIR': str(self.tmp),
                    'PATH': f'{self.tmp}:/usr/local/bin:/usr/bin:/bin', 'GITHUB_ENV': str(self.tmp/'env'),
                    'GITHUB_OUTPUT': str(self.tmp/'out'), 'GITHUB_STEP_SUMMARY': str(self.tmp/'summary')}
        w = yaml.load((ROOT/'.github/workflows/docker-publish.yml').read_text(), Loader=yaml.BaseLoader)
        self.steps = {s['name']: s['run'] for job in w['jobs'].values() for s in job['steps'] if 'run' in s}

    def shim(self, tool, script):
        path = self.tmp/tool
        path.write_text('#!/usr/bin/python3\n' + script)
        path.chmod(0o700)

    def step(self, name, success=True):
        rc = subprocess.run(['bash', '-eu', '-o', 'pipefail', '-c', self.steps[name]],
                            cwd=ROOT, env=self.env).returncode
        self.assertEqual(rc == 0, success, name)

    def test_push_plan_and_public_readback_offline(self):
        # No Docker client/daemon/network: check exact permitted argv and raw-manifest readbacks.
        self.shim('docker', '''import hashlib,json,os,pathlib,sys
args=sys.argv[1:]; tmp=pathlib.Path(os.environ['RUNNER_TEMP']); role=None
for r in ('ci','devcontainer','publisher'):
    local='localhost/geokit-release-'+r+':'+os.environ['CANDIDATE_SHA']; repo='docker.io/fixture/'+r
    tag=repo+':v1.2.3'; image_id='sha256:'+hashlib.sha256(r.encode()).hexdigest()
    manifest=json.dumps({'config': {'digest': image_id}}).encode(); ref=repo+'@sha256:'+hashlib.sha256(manifest).hexdigest()
    if args==['image','inspect','--format','{{.Id}}',local]: print(image_id); break
    if args==['image','tag',local,tag]: break
    if args==['image','push','--platform','linux/amd64',tag]:
        with (tmp/'pushed').open('a') as out: print(tag,file=out)
        break
    if args[:-1]==['buildx','imagetools','inspect','--raw'] and args[-1] in (tag,ref):
        assert json.loads((pathlib.Path(os.environ['DOCKER_CONFIG'])/'config.json').read_text()) == {'auths': {'unused.invalid': {}}}
        sys.stdout.buffer.write(manifest if not (tmp/'corrupt').exists() or args[-1]==tag else b'changed'); break
else: sys.exit('unexpected docker command')
''')
        step = 'Push version tags and verify publicly by digest'
        self.step(step)
        targets = [f'docker.io/fixture/{r}:v1.2.3' for r in p.ROLES]
        self.assertEqual((self.tmp/'pushed').read_text().splitlines(), targets)
        summary = (self.tmp/'summary').read_text()
        self.assertEqual(summary.count('@sha256:'), 3)
        for target in targets:
            self.assertIn(target+' → ', summary)
        (self.tmp/'corrupt').touch(); self.step(step, False)
        self.assertEqual((self.tmp/'pushed').read_text().splitlines(), targets + targets[:1])

    @unittest.skipUnless(os.getenv('GEOKIT_TEST_RELEASE') == '1', 'real release build/archive opt-in')
    def test_credential_free_release_and_archive_transfer(self):
        sha = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
        tag = 'v' + json.loads((ROOT/'package.json').read_text())['version']
        self.env.update(CANDIDATE_SHA=sha, GITHUB_SHA=sha, VERSION_TAG=tag)
        data = json.dumps(evidence()).replace(SHA, sha).replace('v1.2.3', tag)
        (self.tmp/'evidence').write_text(data)
        self.shim('gh', '''import json,os,pathlib,sys
assert sys.argv[1:4]==['api','--hostname','github.com']
print(json.dumps(json.loads((pathlib.Path(os.environ['RUNNER_TEMP'])/'evidence').read_text())[
    sys.argv[4].split('repos/FloraSync/leaflet-geokit/')[1]]))''')
        self.step('Check release provenance and configured destinations')
        self.step('Build and smoke all three images without registry credentials')
        archive = (self.tmp/'out').read_text().split('archive=')[1].strip()
        (self.tmp/'bundle').mkdir(); (self.tmp/'images.tar').rename(self.tmp/'bundle/images.tar')
        self.env['ARCHIVE'] = '0'*64
        load = 'Verify and load smoked images'
        self.step(load, False)
        self.env['ARCHIVE'] = archive
        try:
            self.step(load)
            for role in p.ROLES:
                subprocess.run(['docker', 'image', 'inspect', '--format', '{{.Id}} {{.RepoTags}}',
                                f'localhost/geokit-release-{role}:{sha}'], env=self.env, check=True)
        finally:
            for role in p.ROLES:
                subprocess.run(['docker', 'image', 'rm', f'localhost/geokit-release-{role}:{sha}'], env=self.env)


if __name__ == '__main__':
    unittest.main()
