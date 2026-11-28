"""Package the verified cumulative image upload and official-account auto-reply update."""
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
SPEC = importlib.util.spec_from_file_location('auto_reply_package_helpers', ROOT / 'tools/package-notification-rbac.py')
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
    require(not folder.exists() and not target.exists(), 'Release IDs are immutable')
    build, jar = ROOT / 'dist/index.html', backend / 'target-api/reservation-api-1.0.0.jar'
    for repo, entry in ((ROOT, build), (backend, jar)):
        require(entry.is_file(), 'Build component first: ' + str(entry))
        require(entry.stat().st_mtime >= max(p.stat().st_mtime for p in (repo / 'src').rglob('*') if p.is_file()), 'Build predates sources')
    build_sha, jar_sha = sha(build.read_bytes()), sha(jar.read_bytes())
    payload, checked = {}, {}
    for name, relative in {'service-auto-replies': 'backups/service-auto-replies/result.json', 'wechat-menu': 'backups/wechat-menu/result.json', 'asset-images': 'backups/asset-images/result.json', 'list-editors': 'backups/list-editors/result.json'}.items():
        path = ROOT / relative
        report = json.loads(path.read_bytes())
        require(report.get('status') == 'passed' and not report.get('failure')
                and report.get('errors') == [] and report.get('unknown') == []
                and report.get('liveApisUsed') is False, 'Browser verification failed: ' + name)
        require(report.get('builtIndexSha256') == build_sha and path.stat().st_mtime >= build.stat().st_mtime,
                'Rerun browser verification against current build: ' + name)
        payload[f'validation/{name}.json'] = path.read_bytes()
        checked[name] = report
    responsive_path = ROOT / 'backups/admin-responsive/results.json'
    responsive = json.loads(responsive_path.read_bytes())
    require(responsive.get('status') == 'passed' and responsive.get('errors') == []
            and responsive.get('unknown') == [], 'Responsive verification failed')
    require(responsive.get('builtIndexSha256') == build_sha and responsive_path.stat().st_mtime >= build.stat().st_mtime,
            'Rerun responsive verification against current build')
    payload['validation/admin-responsive.json'] = responsive_path.read_bytes()
    for name, minimum in (('ServiceAutoRepliesIntegrationTest', 16), ('ServiceAutoRepliesMigrationTest', 2), ('MemberWalletIntegrationTest', 18), ('AssetUploadIntegrationTest', 4)):
        path = backend / f'target-api/surefire-reports/TEST-com.yuwatang.reservation.{name}.xml'
        suite = ET.parse(path).getroot()
        require(int(suite.attrib['tests']) >= minimum and all(int(suite.attrib.get(k, 0)) == 0 for k in ('failures', 'errors', 'skipped')), 'Required tests failed: ' + name)
        require(path.stat().st_mtime >= max(p.stat().st_mtime for p in (backend / 'src').rglob('*') if p.is_file()), 'Test report predates source')
        payload[f'validation/{name}.xml'] = path.read_bytes()
    java = PACKAGE.read_tar(backend / 'releases' / f'yuhetang-java-docker-{release}.tar.gz', f'yuhetang-java-docker-{release}/')
    java_report = json.loads(java['validation.json'])
    tests = java_report['backendTests']
    require(tests['tests'] >= 335 and not any(tests[k] for k in ('failures', 'errors', 'skipped')), 'Full backend tests required')
    require(java['reservation.jar'] == jar.read_bytes() and java_report['backendJarSha256'] == jar_sha and java_report['migrationFiles'] == 20, 'Java artifact mismatch')
    with zipfile.ZipFile(jar) as archive:
        require('BOOT-INF/classes/com/yuwatang/reservation/ServiceAutoReplyApi.class' in archive.namelist(), 'Auto-reply API missing')
        require('BOOT-INF/classes/db/migration/V20__service_account_auto_replies.sql' in archive.namelist(), 'Auto-reply schema missing')
    subprocess.run([sys.executable, '-B', '-X', 'utf8', str(ROOT / 'tools/package-release.py'), '--release-id', release], cwd=ROOT, check=True)
    admin = PACKAGE.read_zip(ROOT / 'releases' / f'yuhetang-admin-{release}.zip')
    for name, data in admin.items():
        if name != 'SHA256SUMS':
            require(data == (ROOT / 'dist' / name).read_bytes(), 'Admin artifact differs from build: ' + name)
    for prefix, files in (('server/java/', java), ('server/admin/', admin)):
        payload.update({prefix + name: data for name, data in files.items()})
    for name in ('update.py', 'update.sh'):
        payload[name] = (ROOT / 'deploy/unified' / name).read_bytes().replace(b'\r\n', b'\n')
    payload['tools/configure-service-messages.py'] = (backend / 'tools/configure-service-messages.py').read_bytes().replace(b'\r\n', b'\n')
    payload['docs/服务号自动回复.md'] = (ROOT / 'docs/服务号自动回复.md').read_bytes()
    payload['docs/图片上传与素材选择.md'] = (ROOT / 'docs/图片上传与素材选择.md').read_bytes()
    payload['validation/java-component.json'] = java['validation.json']
    payload['validation/source-files.json'] = json_bytes({'admin': source_snapshot(ROOT), 'java': source_snapshot(backend)})
    updater = subprocess.run([sys.executable, '-B', '-X', 'utf8', str(ROOT / 'tools/test_unified_update.py')], cwd=ROOT, capture_output=True, encoding='utf-8')
    require(updater.returncode == 0, updater.stdout + updater.stderr)
    payload['validation/updater-tests.txt'] = (updater.stdout + updater.stderr).encode('utf-8')
    for width in ('1366', '768', '390', '320'):
        for prefix in ('replies', 'rules', 'balance'):
            payload[f'preview/{prefix}-{width}.png'] = (ROOT / f'backups/service-auto-replies/{prefix}-{width}.png').read_bytes()
    for width in ('1440', '768', '390', '320'):
        for prefix in ('single-image', 'gallery-images'):
            payload[f'preview/{prefix}-{width}.png'] = (ROOT / f'backups/asset-images/{prefix}-{width}.png').read_bytes()
    payload['validation/summary.json'] = json_bytes({
        'releaseId': release, 'scope': 'admin-and-java', 'builtIndexSha256': build_sha, 'javaJarSha256': jar_sha,
        'backendTests': tests, 'browserChecks': {name: len(report['checks']) for name, report in checked.items()},
        'responsiveViewports': len(responsive['viewports']), 'responsiveScreens': len(responsive['results']),
        'newMigration': 'V20__service_account_auto_replies.sql', 'cumulativeMigrationCount': 20,
        'automaticBusinessDataImport': False, 'liveDeploymentPerformed': False,
        'dockerRuntimeTested': False, 'realWechatDeliveryTested': False, 'miniprogramChangedByThisUpdate': False,
    })
    payload['README.md'] = f'''# 图片上传与服务号自动回复整体更新 {release}

本包包含当前累计管理后台与 Java；“服务号自动回复”可设置关注欢迎语、关键词精确/包含回复、菜单 click 回复及未匹配文字回复。会员余额新增“自动查询 / 回复咨询门店”两种方式，绑定、解绑保持系统优先。

## 上传与部署

上传 {title}.tar.gz 和同名 .sha256 两个文件到 /home/ubuntu。无需另传 Java 或后台组件。

```bash
cd /home/ubuntu &&
sha256sum --check {title}.tar.gz.sha256 &&
tar -xzf {title}.tar.gz &&
sudo bash /home/ubuntu/{title}/update.sh --check &&
sudo bash /home/ubuntu/{title}/update.sh
```

成功输出 SUCCESS: SERVER RELEASE {release} 和 Health=healthy。更新后 Ctrl+F5 刷新后台，退出并重新登录以重新取得权限。无需重新上传小程序。

## 图片上传与素材选择

首页封面、养护项目、品牌产品、调理师照片、门店封面、门店及空间相册均支持直接上传和素材选择。上传成功即写入素材库并自动回填当前字段；仍需保存业务资料，品牌草稿仍需发布。上传期间禁止提前保存。支持 JPG/PNG/WebP、单张5MB，相册每批20张。保留旧路径，不删除素材，不修改其他门店。

门店上传归本店，总部维护具体对象时按其所属门店上传；品牌图片为公共素材。素材查看与上传沿用现有独立权限。本功能不新增迁移，现有 V20 数据库不重复初始化。

详见 docs/图片上传与素材选择.md。小程序无需重新打包上传。

## 新后台设置

进入 https://mp-admin.hetuonian.cn/admin 的“服务号自动回复”。总部管理员默认获得权限；自定义总部角色需在“角色与权限”授予查看/维护服务号自动回复。门店角色不能配置全局服务号回复。

配置总开关、欢迎语、规则、未匹配回复，用“测试回复”先看结果，再保存。新规则从下一条收到的消息开始生效。原欢迎语保留，默认不添加其他规则或开启未匹配回复，不会群发。酷鼠旧规则不会自动迁移，请将需要的文案填入后台。

当前需引导咨询门店时，在“会员余额回复 → 余额处理方式”选择“回复咨询门店”并填写文案。余额文字指令与 MEMBER_BALANCE 菜单都只回复该文案，不查询账户；此设置独立于普通自动回复总开关，不改变小程序余额页面、现有账户或绑定。以后切回“自动查询会员余额”即可恢复原查询。旧版本未保存过此项时沿用自动查询；旧页面保存其他内容不会重置已选的余额方式。

预约和消费记录按包含关键词配置，三项可直接填写的文案见 docs/服务号自动回复.md。

## 服务号回调检查（非常重要）

若微信公众平台的服务号消息接收 URL 仍指向酷鼠，新后台不会收到消息。服务号应指向：

https://mp-admin.hetuonian.cn/api/wechat/service/messages

使用服务器已有 SERVICE_MESSAGE_TOKEN、SERVICE_MESSAGE_AES_KEY，安全模式，XML。不要改动小程序客服的独立回调地址。后台只显示参数配置状态，不宣称微信已接通；实际收到新回调后才有处理记录。

如之前已完成服务号余额查询接入，通常沿用原参数及该地址即可，不必重新生成密钥。

仅当页面提示回调参数缺失、或确需与微信平台重新对应时，才在服务器交互执行：

```bash
sudo python3 -B /home/ubuntu/{title}/tools/configure-service-messages.py
sudo bash /home/ubuntu/{title}/update.sh --reload-env
```

按提示在服务器终端输入 Token、43位 EncodingAESKey，回车仅在已有正确值时保留。此工具不设置 AppSecret。参数保存后重建 Java 以加载环境，再在微信服务号平台保存对应消息推送配置。不要把密钥发到聊天或截图。

## 验证

新增精确关键词“回复测试”，回复“裕和堂新后台自动回复测试成功”；保存后用另一微信给服务号发这四个字，并确认微信实际收到。后台重新加载后检查最近记录。

“已生成回复”表示本系统已处理回调，不是微信送达回执。没记录先检查 URL 与签名；有未回复记录再检查规则匹配；有回复记录但没收到再核对加密及响应日志。测试预览不会发送或生成记录。

完整配置说明见 docs/服务号自动回复.md。

## 数据与验证范围

使用既有整体更新脚本，先备份本项目独立数据库、环境配置、上传文件与后台，再切换 Java 和后台。保留旧容器；备份位置以脚本输出为准，一般在 /var/backups/yuhetang-unified/。不修改其他数据库或安装网关。

V20 加入自动回复配置/处理记录及独立权限。余额处理方式存于既有 JSON 配置，不增加或改写已发布的迁移。累计包包括 V1–V20，旧环境只执行未执行的迁移。已有预约、会员、余额、客服、门店品项、菜单及模板设置保留；不初始化业务数据、不自动补导，不改变微信公众平台设置。

本地 Java 全量 {tests['tests']} 项测试通过，失败/错误/跳过为0，包含素材上传4项、自动回复16项、升级保留2项和会员余额18项回归。后台 TypeScript/Vite 构建通过；自动回复 {len(checked['service-auto-replies']['checks'])} 组浏览器检查和服务号菜单 {len(checked['wechat-menu']['checks'])} 组回归通过；包括320/390/768/1366布局、未保存预览、权限、版本冲突、加密签名、重试去重及余额处理方式切换。图片专项 {len(checked['asset-images']['checks'])} 组及多行编辑器 {len(checked['list-editors']['checks'])} 组浏览器检查通过。更新脚本测试见 validation/updater-tests.txt。

多端回归覆盖 {len(responsive['viewports'])} 种窗口尺寸、{len(responsive['results'])} 个页面/状态检查，包含预约弹窗、门店与内容编辑、客户与角色弹窗、客服、通知及素材模块，无页面水平溢出或浏览器异常。

未执行线上部署、生产 Docker 运行或真实微信送达测试；源码未自动提交推送。

Admin index SHA256: {build_sha}
Java JAR SHA256: {jar_sha}
'''.encode('utf-8')
    payload['manifest.json'] = json_bytes({
        'schemaVersion': 1, 'releaseId': release, 'scope': 'admin-and-java',
        'createdAt': dt.datetime.now(dt.timezone.utc).isoformat(), 'javaJarSha256': jar_sha, 'builtIndexSha256': build_sha,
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
            entry.mtime = int(dt.datetime.now(dt.timezone.utc).timestamp())
            archive.addfile(entry, io.BytesIO(data))
    with tarfile.open(target, 'r:gz') as archive:
        require(len(archive.getmembers()) == len(payload), 'Archive file count mismatch')
        for entry in archive:
            require(entry.isfile() and entry.name.startswith(title + '/'), 'Invalid archive entry')
            name = entry.name[len(title) + 1:]
            require(name in payload and archive.extractfile(entry).read() == payload[name], 'Archive bytes mismatch')
    Path(str(target) + '.sha256').write_text(sha(target.read_bytes()) + '  ' + target.name + '\n', encoding='ascii')
    PACKAGE.check_outer(target)
    (ROOT / 'releases' / (title + '.README.md')).write_bytes(payload['README.md'])
    print(json.dumps({'status': 'verified', 'release': release, 'archive': str(target), 'bytes': target.stat().st_size,
                      'sha256': sha(target.read_bytes()), 'files': len(payload)}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
