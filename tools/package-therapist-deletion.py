"""Deliver therapist deletion with the current admin, Java and existing server updater."""
import argparse
import datetime as dt
import importlib.util
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import xml.etree.ElementTree as ET
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('therapist_release_helpers', ROOT / 'tools/package-notification-rbac.py')
HELPERS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(HELPERS)
PACKAGE, require = HELPERS.PACKAGE, HELPERS.require
sha, json_bytes, source_snapshot = HELPERS.sha, HELPERS.json_bytes, HELPERS.source_snapshot


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--release-id', required=True)
    release = parser.parse_args().release_id
    require(re.fullmatch(r'\d{8}-\d{6}', release), 'Invalid release ID')
    backend = ROOT.parent / 'yuhetang-miniprogram-backend'
    title = f'yuhetang-server-update-{release}'
    folder, target = ROOT / 'releases' / title, ROOT / 'releases' / (title + '.tar.gz')
    sidecar = Path(str(target) + '.sha256')
    require(not any(path.exists() for path in (folder, target, sidecar)), 'Release IDs are immutable')
    build, jar = ROOT / 'dist/index.html', backend / 'target-api/reservation-api-1.0.0.jar'
    for repo, entry in ((ROOT, build), (backend, jar)):
        require(entry.is_file(), 'Build component first: ' + str(entry))
        latest = max(path.stat().st_mtime for path in (repo / 'src').rglob('*') if path.is_file())
        require(entry.stat().st_mtime >= latest, 'Build predates current source: ' + str(entry))
    build_sha, jar_sha = sha(build.read_bytes()), sha(jar.read_bytes())
    report_path = ROOT / 'backups/therapist-deletion/result.json'
    report = json.loads(report_path.read_bytes())
    require(report.get('status') == 'passed' and not report.get('failure')
            and report.get('errors') == [] and report.get('unknown') == []
            and report.get('liveApisUsed') is False and len(report['checks']) >= 7, 'Browser verification failed')
    require(report.get('builtIndexSha256') == build_sha and report_path.stat().st_mtime >= build.stat().st_mtime,
            'Rerun browser verification against this build')
    suite_path = backend / 'target-api/surefire-reports/TEST-com.yuwatang.reservation.TherapistDeletionIntegrationTest.xml'
    suite = ET.parse(suite_path).getroot()
    require(int(suite.attrib['tests']) >= 12 and not any(int(suite.attrib.get(k, 0)) for k in ('failures', 'errors', 'skipped')),
            'Therapist deletion integration tests must pass')
    require(suite_path.stat().st_mtime >= max(path.stat().st_mtime for path in (backend / 'src').rglob('*') if path.is_file()),
            'Rerun backend verification after source changes')
    java = PACKAGE.read_tar(backend / 'releases' / f'yuhetang-java-docker-{release}.tar.gz', f'yuhetang-java-docker-{release}/')
    java_report = json.loads(java['validation.json'])
    tests = java_report['backendTests']
    require(tests['tests'] >= 309 and not any(tests[k] for k in ('failures', 'errors', 'skipped')), 'Full backend verification required')
    require(java['reservation.jar'] == jar.read_bytes() and java_report['backendJarSha256'] == jar_sha, 'Java artifact mismatch')
    with zipfile.ZipFile(jar) as archive:
        for name in ('AdminApi', 'AdminService'):
            require(b'deleteTherapist' in archive.read(f'BOOT-INF/classes/com/yuwatang/reservation/{name}.class'),
                    'Deletion implementation missing from JAR: ' + name)
    subprocess.run([sys.executable, '-B', '-X', 'utf8', str(ROOT / 'tools/package-release.py'), '--release-id', release], cwd=ROOT, check=True)
    admin = PACKAGE.read_zip(ROOT / 'releases' / f'yuhetang-admin-{release}.zip')
    for name, data in admin.items():
        if name != 'SHA256SUMS':
            require(data == (ROOT / 'dist' / name).read_bytes(), 'Admin artifact differs from build: ' + name)
    payload = {prefix + name: data for prefix, files in (('server/java/', java), ('server/admin/', admin)) for name, data in files.items()}
    for name in ('update.py', 'update.sh'):
        payload[name] = (ROOT / 'deploy/unified' / name).read_bytes().replace(b'\r\n', b'\n')
    updater = subprocess.run([sys.executable, '-B', '-X', 'utf8', str(ROOT / 'tools/test_unified_update.py')],
                             cwd=ROOT, capture_output=True, encoding='utf-8')
    require(updater.returncode == 0, updater.stdout + updater.stderr)
    payload['validation/updater-tests.txt'] = (updater.stdout + updater.stderr).encode('utf-8')
    payload['validation/java-component.json'] = java['validation.json']
    payload['validation/therapist-deletion-tests.xml'] = suite_path.read_bytes()
    payload['validation/therapist-deletion-browser.json'] = report_path.read_bytes()
    payload['validation/source-files.json'] = json_bytes({'admin': source_snapshot(ROOT), 'java': source_snapshot(backend)})
    for name in ('headquarters-1366', 'headquarters-768', 'headquarters-390', 'headquarters-320', 'branch-confirmation-390'):
        payload[f'preview/{name}.png'] = (ROOT / 'backups/therapist-deletion' / (name + '.png')).read_bytes()
    payload['validation/summary.json'] = json_bytes({
        'releaseId': release, 'scope': 'admin-and-java', 'builtIndexSha256': build_sha, 'javaJarSha256': jar_sha,
        'backendTests': tests, 'therapistDeletionTests': int(suite.attrib['tests']), 'browserChecks': len(report['checks']),
        'newMigrationCount': 0, 'cumulativeMigrationCount': java_report['migrationFiles'], 'automaticDataImport': False,
        'liveDeploymentPerformed': False, 'dockerRuntimeTested': False, 'realWechatDeliveryTested': False,
        'miniprogramChangedByThisUpdate': False,
    })
    payload['README.md'] = f'''# 调理师删除功能更新 {release}

本包包含当前累计管理后台与 Java，使用已有整体更新程序。既有业务资料保留，不重新初始化、不自动导入老师或品项。本次删除功能无新增数据库结构迁移；累计 Java 会按服务器现状补齐已有迁移。本次无需重新上传小程序。

## 部署

将外层 {title}.tar.gz 和同名 .sha256 上传到 /home/ubuntu，再执行：

```bash
cd /home/ubuntu
sha256sum --check {title}.tar.gz.sha256 &&
tar -xzf {title}.tar.gz &&
sudo bash /home/ubuntu/{title}/update.sh --check &&
sudo bash /home/ubuntu/{title}/update.sh
```

成功标记：SUCCESS: SERVER RELEASE {release}，Java Health=healthy。更新后打开 https://mp-admin.hetuonian.cn/admin，按 Ctrl+F5 刷新；手机关闭旧页面重新进入。

更新程序先检查并备份专用业务库、配置、上传文件和后台，再切换 Java 与后台静态文件。备份目录以实际输出为准，通常位于 /var/backups/yuhetang-unified/。保留原 Java 容器。复用服务器现有数据库与微信配置。

## 使用与权限

调理师管理 → 老师卡片中的“删除” → 确认姓名与门店 → 确认删除。点击取消不会提交请求；处理中禁止重复提交。

使用现有 therapists:write“调理师维护”权限。总部可操作其可见门店，门店账号只能删除本店老师；只读账号不显示删除入口，接口也会拒绝无权限操作。

有 PENDING（待确认）、CONFIRMED（已确认）或 ARRIVED（已到店）预约将该老师列为客户意向或实际接待人时，拒绝删除并提示关联数量。请先处理完相关预约；仅把老师停用或预约时间已过，不会自动结束预约。

删除后，后台列表、小程序意向选择与前台实际分配中均不再提供该老师。内部保留历史关联与老师姓名，已完成、已取消、未到店的预约及处理记录保留，并记录删除人、时间和操作日志。

旧页面不能再次保存已删除资料，旧 Excel 中被删除的编号会预检失败、整批不写入。如需重新建档，请通过新增功能或新的导入编号处理；删除不影响其他老师或其他门店资料。

## 验证

- TypeScript 与 Vite 构建通过。
- Java 全量 {tests['tests']} 项测试通过，失败、错误、跳过均为0，含本次12项删除集成测试。
- 浏览器 {len(report['checks'])} 组检查通过：1366/768/390/320宽度，总部/门店/只读账号，确认取消、预约拦截、重复点击与列表刷新。
- 使用隔离测试数据库与本地浏览器接口夹具；validation/ 为实际测试报告与源码哈希，preview/ 为实际页面截图。
- 本地未执行生产部署、目标 Docker 运行或真实微信发送。

Admin index SHA256: {build_sha}
Java JAR SHA256: {jar_sha}
'''.encode('utf-8')
    payload['manifest.json'] = json_bytes({
        'schemaVersion': 1, 'releaseId': release, 'scope': 'admin-and-java',
        'createdAt': dt.datetime.now(dt.timezone.utc).isoformat(), 'javaJarSha256': jar_sha,
        'builtIndexSha256': build_sha, 'automaticDataImport': False,
        'files': [{'path': name, 'bytes': len(data), 'sha256': sha(data)} for name, data in sorted(payload.items())],
    })
    payload['SHA256SUMS'] = ''.join(sha(data) + '  ' + name + '\n' for name, data in sorted(payload.items())).encode('utf-8')
    for name, data in payload.items():
        path = folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    PACKAGE.UPDATE.verify_package(folder)
    with tarfile.open(target, 'x:gz', compresslevel=6) as archive:
        for name, data in sorted(payload.items()):
            entry = tarfile.TarInfo(title + '/' + name)
            entry.size, entry.mode = len(data), 0o755 if name.endswith('.sh') else 0o644
            entry.mtime = int(dt.datetime.now().timestamp())
            archive.addfile(entry, io.BytesIO(data))
    with tarfile.open(target, 'r:gz') as archive:
        require(len(archive.getmembers()) == len(payload), 'Archive file count mismatch')
        for entry in archive:
            require(entry.isfile() and entry.name.startswith(title + '/'), 'Invalid archive entry')
            name = entry.name[len(title) + 1:]
            require(name in payload and archive.extractfile(entry).read() == payload[name], 'Archive bytes mismatch')
            require(entry.mode == (0o755 if name.endswith('.sh') else 0o644), 'Archive mode mismatch')
    sidecar.write_text(sha(target.read_bytes()) + '  ' + target.name + '\n', encoding='ascii')
    PACKAGE.check_outer(target)
    (ROOT / 'releases' / (title + '.README.md')).write_bytes(payload['README.md'])
    print(json.dumps({'status': 'verified', 'release': release, 'archive': str(target), 'checksum': str(sidecar),
                      'bytes': target.stat().st_size, 'sha256': sha(target.read_bytes()), 'files': len(payload)}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
