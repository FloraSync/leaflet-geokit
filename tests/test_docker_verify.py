"""Offline Docker verification contract; opt in to the actual builds on a reviewed checkout."""
import fnmatch
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

import yaml


ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = '.github/workflows/docker-verify.yml'
EXPECTED = {
    'ci': ('docker/Dockerfile.CI', 'scripts/ci-entry.sh'),
    'devcontainer': ('docker/Dockerfile.devcontainer', ''),
    'publisher': ('docker/Dockerfile.publisher', 'scripts/publisher-entry.sh'),
}


class DockerVerify(unittest.TestCase):
    def setUp(self):
        self.assertTrue((ROOT / WORKFLOW).is_file(), 'missing PR build-only workflow')
        self.workflow = yaml.load((ROOT / WORKFLOW).read_text(), Loader=yaml.BaseLoader)
        self.job = self.workflow['jobs']['verify']
        self.rows = self.job['strategy']['matrix']['include']

    def test_single_input_triggers(self):
        triggers = self.workflow['on']
        self.assertEqual(set(triggers), {'pull_request', 'workflow_dispatch'})
        patterns = triggers['pull_request']['paths']
        for path in (WORKFLOW, 'docker/verify-smoke.sh', 'tests/test_docker_verify.py',
                     *[p for inputs in EXPECTED.values() for p in inputs if p]):
            with self.subTest(path=path):
                self.assertTrue(any(fnmatch.fnmatchcase(path, p) for p in patterns))
        self.assertFalse(any(fnmatch.fnmatchcase('src/index.ts', p) for p in patterns))

    def test_matrix_uses_real_inputs(self):
        self.assertCountEqual([r['image'] for r in self.rows], EXPECTED.keys())
        for row in self.rows:
            file, entry = EXPECTED[row['image']]
            self.assertEqual((row['file'], row['entry']), (file, entry))
            copies = [line.split()[1] for line in (ROOT / file).read_text().splitlines()
                      if line.startswith('COPY ')]
            self.assertEqual(copies, [entry] if entry else [])
            if entry:
                self.assertTrue((ROOT / entry).is_file())

    def test_build_only_permissions(self):
        self.assertEqual(self.workflow['permissions'], {'contents': 'read'})
        self.assertEqual(set(self.workflow['jobs']), {'policy', 'verify'})
        checkout, build = self.job['steps']
        self.assertRegex(checkout['uses'], r'^actions/checkout@[0-9a-f]{40}$')
        self.assertEqual(checkout['with']['persist-credentials'], 'false')
        self.assertNotRegex(str(self.workflow), r'(?i)secrets\.|docker/login|docker\s+(push|login)|--push\b|id-token:')
        self.assertNotIn('${{', build['run'])  # Matrix values enter the shell as data.

    @unittest.skipUnless(os.getenv('GEOKIT_TEST_IMAGES') == '1', 'local Docker build opt-in')
    def test_built_images(self):
        # Run the same checked-in Bash as Actions, not an imitation of the build.
        # Only run this opt-in against source you have reviewed for your local engine.
        step = self.job['steps'][-1]
        for row in self.rows:
            with self.subTest(image=row['image']), tempfile.TemporaryDirectory() as tmp:
                env = {'PATH': '/usr/local/bin:/usr/bin:/bin', 'HOME': tmp, 'TMPDIR': tmp}
                for key in ('image', 'file', 'entry'):
                    self.assertEqual(step['env'][key.upper()], '${{ matrix.' + key + ' }}')
                    env[key.upper()] = row[key]
                subprocess.run(['bash', '-eu', '-o', 'pipefail', '-c', step['run']],
                               cwd=ROOT, env=env, check=True)


if __name__ == '__main__':
    unittest.main()
