"""Select only local, revision-stamped workflow fixtures or the standard CI images."""
import os
import re

REVISION = os.environ.get('AXILDB_WORKFLOW_REHEARSAL', 'unknown')
if REVISION != 'unknown' and not re.fullmatch('[0-9a-f]{40}', REVISION):
    raise ValueError('Expected a full workflow fixture revision')
PREFIX = 'axil-phase2:' if REVISION == 'unknown' else 'axil-workflow-test:' + REVISION + '-'


def select_images(config):
    for service in config['services'].values():
        image = service.get('image', '')
        if image.startswith('axil-phase2:'):
            service['image'] = PREFIX + image.split(':', 1)[1]
