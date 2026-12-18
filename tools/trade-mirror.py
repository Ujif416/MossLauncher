"""Prepare immutable Moss Trade covers. Upload only on explicit --publish."""
import hashlib
import json
from pathlib import Path
import re
import sys
import zipfile

root = Path(__file__).resolve().parents[1]
bucket = '16ea7843-721c-40d2-8233-7e888b857134'
covers = json.loads((root / 'src/shared/trade-art.json').read_text(encoding='utf-8'))
files = {}
for name, digest in covers.items():
    if not re.fullmatch(r'[a-z0-9_]+\.png', name):
        raise ValueError(name)
    data = (root / 'assets/mosslauncher-complete/trade' / name).read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(name)
    files[f'launcher/trade/{digest}.png'] = data
out = root / 'exports/Moss-Store/Timeweb-Trade.zip'
out.parent.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as archive:
    for key, data in files.items():
        archive.writestr(key, data)
with zipfile.ZipFile(out) as archive:
    if archive.testzip() is not None or any(archive.read(k) != data for k, data in files.items()):
        raise ValueError('Bad archive')
print(len(covers), 'covers,', len(files), 'unique objects')
if sys.argv[1:] == ['--publish']:
    import boto3
    from botocore.config import Config
    client = boto3.client('s3', endpoint_url='https://s3.twcstorage.ru', region_name='ru-1',
                          config=Config(s3={'addressing_style': 'path'}, request_checksum_calculation='when_required'))
    for key, data in files.items():
        client.put_object(Bucket=bucket, Key=key, Body=data, ContentType='image/png',
                          CacheControl='public, max-age=31536000, immutable')
        if client.get_object(Bucket=bucket, Key=key)['Body'].read() != data:
            raise ValueError('Remote checksum mismatch: ' + key)
    print('Timeweb objects verified')
