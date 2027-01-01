"""Build a signed Android client with the local Android SDK, JDK 17 and pywin32."""
import os, sys, secrets, subprocess, shutil, tempfile, json, zipfile, hashlib
from pathlib import Path
from xml.etree import ElementTree
from urllib.request import build_opener, ProxyHandler
from ipaddress import IPv4Address, IPv4Network
import win32crypt
from contextlib import chdir

ROOT=Path(__file__).resolve().parent.parent
APP=ROOT/'android'
OUT=ROOT/'dist'
OUT.mkdir(exist_ok=True)
if os.environ.get("CIB_ANDROID_JAR") and os.environ.get("CIB_ANDROID_BUILD_TOOLS"):
    ANDROID_JAR=Path(os.environ["CIB_ANDROID_JAR"]).resolve(strict=True)
    TOOLS=Path(os.environ["CIB_ANDROID_BUILD_TOOLS"]).resolve(strict=True)
else:
    SDK=Path(os.environ.get("ANDROID_SDK_ROOT") or os.environ["ANDROID_HOME"])
    ANDROID_JAR=SDK/'platforms'/'android-34'/'android.jar'
    TOOLS=SDK/'build-tools'/'34.0.0'
PERSONAL='--local' in sys.argv
VERSION=ElementTree.parse(APP/'AndroidManifest.xml').getroot().attrib['{http://schemas.android.com/apk/res/android}versionName']
NAME='CodeInBed-Android-v'+VERSION+('-personal' if PERSONAL else '')
KEYDIR=Path(os.environ["LOCALAPPDATA"])/'CodeInBed'/'AndroidSigning'
KEYDIR.mkdir(parents=True,exist_ok=True)
KEY=KEYDIR/'codeinbed.p12'
PROTECTED=KEYDIR/'password.dpapi'
def run(*args,env=None):
    subprocess.run([str(x) for x in args],check=True,env=env)

def signing():
    if KEY.exists() and not PROTECTED.exists():raise RuntimeError('Missing protected password. Restore the signing backup.')
    if not PROTECTED.exists():
        pw=secrets.token_urlsafe(36).encode('ascii')
        with PROTECTED.open('xb') as f:f.write(win32crypt.CryptProtectData(pw,'CodeInBed Android',None,None,None,1))
    password=win32crypt.CryptUnprotectData(PROTECTED.read_bytes(),None,None,None,1)[1].decode('ascii')
    env=dict(os.environ,CIB_SIGNING_PASS=password)
    if not KEY.exists():
        if (KEYDIR/'identity.sha256').exists():raise RuntimeError('Missing signing key. Restore the signing backup.')
        run('keytool','-genkeypair','-alias','codeinbed','-keyalg','RSA','-keysize','3072','-sigalg','SHA256withRSA',
            '-validity','10000','-dname','CN=CodeInBed Android, O=CodeInBed','-storetype','PKCS12',
            '-keystore',KEY,'-storepass:env','CIB_SIGNING_PASS','-keypass:env','CIB_SIGNING_PASS',env=env)
    identity=KEYDIR/'identity.sha256'
    digest=hashlib.sha256(KEY.read_bytes()).hexdigest()
    if identity.exists() and identity.read_text().strip()!=digest:raise RuntimeError('Signing identity changed')
    if not identity.exists():identity.write_text(digest)
    return env

lan=tail=''
if PERSONAL:
    ep=json.loads((ROOT/'.runtime'/'endpoint.json').read_text(encoding='utf-8-sig'))
    port=int(ep['port'])
    assert 1024<=port<=65535
    with build_opener(ProxyHandler({})).open('http://127.0.0.1:%d/api/local/status'%port,timeout=5) as response:
        status=json.load(response)
    assert status['pid']==ep['pid'] and status['name']=='codeinbed'
    for key in ('lanIp','remoteIp'):
        value=status['networks'].get(key)
        if not value:continue
        ip=IPv4Address(value)
        if key=='remoteIp':
            assert ip in IPv4Network('100.64.0.0/10')
            tail='%s:%d'%(ip,port)
        else:
            assert any(ip in IPv4Network(r) for r in ('10.0.0.0/8','172.16.0.0/12','192.168.0.0/16'))
            lan='%s:%d'%(ip,port)

with tempfile.TemporaryDirectory(prefix='cib-android-') as folder, chdir(folder):
    shutil.copyfile(ANDROID_JAR,'android.jar')
    shutil.copytree(APP/'res','res')
    for f in ['AndroidManifest.xml','MainActivity.java','Endpoint.java']:shutil.copyfile(APP/f,f)
    Path('Defaults.java').write_text('package io.github.feifengark.codeinbed; final class Defaults {static final String LAN="%s",TAIL="%s";}'%(lan,tail),encoding='ascii')
    aapt=TOOLS/'aapt2.exe'
    run(aapt,'compile','--dir','res','-o','resources.zip')
    run(aapt,'link','-I','android.jar','--manifest','AndroidManifest.xml','--java','gen','--min-sdk-version','26','--target-sdk-version','34','-o','base.apk','resources.zip')
    Path('classes').mkdir()
    run('javac','-encoding','UTF-8','-source','8','-target','8','-bootclasspath','android.jar'+os.pathsep+str(TOOLS/'core-lambda-stubs.jar'),'-d','classes','MainActivity.java','Defaults.java','Endpoint.java',*Path('gen').rglob('*.java'))
    run('java','-cp',TOOLS/'lib'/'d8.jar','com.android.tools.r8.D8','--release','--min-api','26','--lib','android.jar','--output','.',*Path('classes').rglob('*.class'))
    with zipfile.ZipFile('base.apk','a') as z:z.write('classes.dex',compress_type=zipfile.ZIP_DEFLATED)
    run(TOOLS/'zipalign.exe','-f','4','base.apk','aligned.apk')
    sign=['java','-jar',TOOLS/'lib'/'apksigner.jar']
    run(*sign,'sign','--ks',KEY,'--ks-key-alias','codeinbed','--ks-pass','env:CIB_SIGNING_PASS','--key-pass','env:CIB_SIGNING_PASS',
        '--v1-signing-enabled','true','--v2-signing-enabled','true','--v3-signing-enabled','true','--v4-signing-enabled','false','--out','signed.apk','aligned.apk',env=signing())
    run(*sign,'verify','--verbose','--print-certs','signed.apk')
    run(TOOLS/'zipalign.exe','-c','4','signed.apk')
    with zipfile.ZipFile('signed.apk') as apk:
        assert apk.testzip() is None
        assert {'AndroidManifest.xml','classes.dex','resources.arsc'}.issubset(apk.namelist())
        if PERSONAL:
            assert not tail or tail.encode() in apk.read('classes.dex')
            assert not lan or lan.encode() in apk.read('classes.dex')
    target=OUT/(NAME+'.apk')
    shutil.copyfile('signed.apk',target)
    checksum=hashlib.sha256(target.read_bytes()).hexdigest()
    (OUT/(NAME+'.apk.sha256')).write_text(checksum+'  '+target.name+'\n',encoding='ascii')
    print('Built',target.name,target.stat().st_size,checksum)
