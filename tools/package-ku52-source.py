"""Package the verified cumulative Ku52-source, image and auto-reply update."""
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
    parser.add_argument('--daily', action='store_true', help='Include the automatic daily queue and existing-worker upgrade')
    parser.add_argument('--scheduling', action='store_true', help='Include verified store schedule conflict handling and delete/edit UI')
    parser.add_argument('--fast-member-query', action='store_true', help='Include verified top member-query fast path and priority first queries')
    parser.add_argument('--member-matching', action='store_true', help='Include verified member identity matching and V21 without merging business data')
    args = parser.parse_args()
    require(not args.scheduling or args.daily, 'Scheduling package must retain the cumulative daily sync update')
    require(not args.fast_member_query or (args.daily and args.scheduling), 'Fast query package must retain daily sync and scheduling fixes')
    require(not args.member_matching or args.fast_member_query, 'Member matching package must retain the cumulative fast-query update')
    release = args.release_id
    require(re.fullmatch(r'\d{8}-\d{6}', release), 'Invalid release ID')
    backend = ROOT.parent / 'yuhetang-miniprogram-backend'
    commits = {name: PACKAGE.clean_commit(repo) for name, repo in
               (('admin', ROOT), ('java', backend), ('miniprogram', ROOT.parent / 'yuhetang-miniprogram'))} if args.member_matching else {}
    title = f'yuhetang-server-update-{release}'
    folder, target = ROOT / 'releases' / title, ROOT / 'releases' / (title + '.tar.gz')
    require(not folder.exists() and not target.exists(), 'Release IDs are immutable')
    build, jar = ROOT / 'dist/index.html', backend / 'target-api/reservation-api-1.0.0.jar'
    for repo, entry in ((ROOT, build), (backend, jar)):
        require(entry.is_file(), 'Build component first: ' + str(entry))
        require(entry.stat().st_mtime >= max(p.stat().st_mtime for p in (repo / 'src').rglob('*') if p.is_file()), 'Build predates sources')
    build_sha, jar_sha = sha(build.read_bytes()), sha(jar.read_bytes())
    payload, checked = {}, {}
    for name, relative in {'service-auto-replies': 'backups/service-auto-replies/result.json', 'wechat-menu': 'backups/wechat-menu/result.json', 'asset-images': 'backups/asset-images/result.json', 'list-editors': 'backups/list-editors/result.json', 'ku52-source': 'backups/ku52-source/result.json'}.items():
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
    for name, minimum in (('ServiceAutoRepliesIntegrationTest', 16), ('ServiceAutoRepliesMigrationTest', 2), ('MemberWalletIntegrationTest', 18), ('AssetUploadIntegrationTest', 4), ('Ku52SourceModeIntegrationTest', 11)):
        path = backend / f'target-api/surefire-reports/TEST-com.yuwatang.reservation.{name}.xml'
        suite = ET.parse(path).getroot()
        require(int(suite.attrib['tests']) >= minimum and all(int(suite.attrib.get(k, 0)) == 0 for k in ('failures', 'errors', 'skipped')), 'Required tests failed: ' + name)
        require(path.stat().st_mtime >= max(p.stat().st_mtime for p in (backend / 'src').rglob('*') if p.is_file()), 'Test report predates source')
        payload[f'validation/{name}.xml'] = path.read_bytes()
    if args.daily:
        daily_test = backend / 'target-api/surefire-reports/TEST-com.yuwatang.reservation.Ku52DailySyncIntegrationTest.xml'
        suite = ET.parse(daily_test).getroot()
        require(int(suite.attrib['tests']) >= 11 and all(int(suite.attrib.get(k, 0)) == 0 for k in ('failures', 'errors', 'skipped')), 'Daily sync tests must pass')
        require(daily_test.stat().st_mtime >= max(p.stat().st_mtime for p in (backend / 'src').rglob('*') if p.is_file()), 'Daily tests predate sources')
        payload['validation/Ku52DailySyncIntegrationTest.xml'] = daily_test.read_bytes()
    java = PACKAGE.read_tar(backend / 'releases' / f'yuhetang-java-docker-{release}.tar.gz', f'yuhetang-java-docker-{release}/')
    java_report = json.loads(java['validation.json'])
    tests = java_report['backendTests']
    require(tests['tests'] >= 346 and not any(tests[k] for k in ('failures', 'errors', 'skipped')), 'Full backend tests required')
    require(java['reservation.jar'] == jar.read_bytes() and java_report['backendJarSha256'] == jar_sha
            and java_report['migrationFiles'] == (21 if args.member_matching else 20), 'Java artifact mismatch')
    if args.member_matching:
        require(java_report.get('sourceCommit') == commits['java'] and java_report.get('sourceWorkingTreeDirty') is False,
                'Java artifact must match the clean committed source')
        require(tests['tests'] >= 408, 'Full member identity regression required')
    with zipfile.ZipFile(jar) as archive:
        require('BOOT-INF/classes/com/yuwatang/reservation/MemberDataSource.class' in archive.namelist(), 'Member source authority missing')
        require('BOOT-INF/classes/com/yuwatang/reservation/ServiceAutoReplyApi.class' in archive.namelist(), 'Auto-reply API missing')
        require('BOOT-INF/classes/db/migration/V20__service_account_auto_replies.sql' in archive.namelist(), 'Auto-reply schema missing')
        if args.member_matching:
            require('BOOT-INF/classes/db/migration/V21__member_identity_matching.sql' in archive.namelist()
                    and 'BOOT-INF/classes/com/yuwatang/reservation/MemberMatching.class' in archive.namelist(),
                    'Member identity implementation and migration missing')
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
    payload['docs/酷鼠会员查询与独立记账预留.md'] = (ROOT / 'docs/酷鼠会员查询与独立记账预留.md').read_bytes()
    worker = backend / 'deploy/ku52-sync'
    for name in ('worker.py', 'session_auth.py', 'authctl.py', 'configure.py', 'install.sh', 'requirements.txt', 'yuhetang-ku52-sync.service', 'yuhetang-ku52-sync.timer', 'README.md'):
        payload['member-sync/' + name] = (worker / name).read_bytes().replace(b'\r\n', b'\n')
    exporter = ROOT.parent / 'ku52-member-exporter'
    for original, name in (('ku52_export.py', 'ku52_export.py'), ('ku52_data.py', 'ku52_data.py'), ('config/member-import.json', 'stores.json')):
        payload['member-sync/' + name] = (exporter / original).read_bytes().replace(b'\r\n', b'\n')
    run = subprocess.run([sys.executable, '-B', '-X', 'utf8', str(backend / 'tools/test_ku52_sync_worker.py')], cwd=backend, capture_output=True, encoding='utf-8')
    require(run.returncode == 0, run.stdout + run.stderr)
    payload['validation/ku52-worker-tests.txt'] = (run.stdout + run.stderr).encode('utf-8')
    for script, report in (('test_ku52_source_config.py', 'ku52-source-config-tests.txt'), ('test_docker_java_env.py', 'docker-env-tests.txt')):
        run = subprocess.run([sys.executable, '-B', '-X', 'utf8', str(backend / 'tools' / script)], cwd=backend, capture_output=True, encoding='utf-8')
        require(run.returncode == 0, run.stdout + run.stderr)
        payload['validation/' + report] = (run.stdout + run.stderr).encode('utf-8')
    for width in ('1440', '768', '390', '320'):
        for prefix in ('source-wallet', 'source-consumption'):
            payload[f'preview/{prefix}-{width}.png'] = (ROOT / f'backups/ku52-source/{prefix}-{width}.png').read_bytes()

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
        'dockerRuntimeTested': False, 'realWechatDeliveryTested': False, 'miniprogramChangedByThisUpdate': True, 'sourceMode': 'KU52', 'liveKu52ReadVerified': False, 'sourceSessionIncluded': False,
    })
    payload['README.md'] = f'''# 酷鼠会员查询与累计后台更新 {release}

本包包含当前累计管理后台、Java 和酷鼠只读同步程序，保留前一版图片上传、素材选择及服务号自动回复。本次生产默认以酷鼠为会员余额和消费记录来源；本地期初、充值、扣款和历史补录暂不开放，原数据仍保留。

## 上传并校验

上传 {title}.tar.gz 和同名 .sha256 两个文件到 /home/ubuntu。源站登录会话另行私下传输，不包含在本包中。

```bash
cd /home/ubuntu &&
sha256sum --check {title}.tar.gz.sha256 &&
tar -xzf {title}.tar.gz &&
cd /home/ubuntu/{title}
```

## 准备酷鼠连接并切换服务

若服务器尚未接入酷鼠或会话已失效，先在本机正常登录酷鼠，将仅该源站的会话文件私下上传至 /home/ubuntu/yuhetang-ku52-browser-state.json。请勿上传到网站目录或发到聊天。

```bash
sudo chmod 600 /home/ubuntu/yuhetang-ku52-browser-state.json &&
sudo python3 -B member-sync/configure.py --session /home/ubuntu/yuhetang-ku52-browser-state.json --interval-seconds 300 &&
sudo bash update.sh --check &&
sudo bash update.sh --reload-env
```

已有有效私有会话时，上述 configure.py 可不带 --session（也无需 chmod 新文件）。配置工具明确设置 MEMBER_DATA_SOURCE=KU52 并备份原配置。不要用 docker restart 代替重建容器加载环境。

成功输出 SUCCESS: SERVER RELEASE {release} 和 Health=healthy，随后安装/更新采集任务：

```bash
sudo systemctl stop yuhetang-ku52-sync.timer 2>/dev/null || true
sudo systemctl stop yuhetang-ku52-sync.service 2>/dev/null || true
sudo bash member-sync/install.sh
```

在后台打开一个有手机号的客户的会员余额，点击一次“更新酷鼠数据”，再执行：

```bash
sudo systemctl start yuhetang-ku52-sync.service
sudo journalctl -u yuhetang-ku52-sync.service -n 30 --no-pager
```

确认 READY 并核对数据后启用周期查询：

```bash
sudo systemctl enable --now yuhetang-ku52-sync.timer
sudo systemctl list-timers --all yuhetang-ku52-sync.timer
```

LOGIN_REQUIRED 需恢复正常登录；IDLE 只表示没有到期任务，不代表连接验证成功。真实源站当前尚未联调完成，本包不包含会话、密码、客户数据，不承诺秒级同步或全量消费历史。

完整规则、登录方法、故障状态与以后独立记账的切换条件见 docs/酷鼠会员查询与独立记账预留.md。刷新仅请求后台排队，页面每15秒读取最新已同步结果，源站默认约5分钟到期并按队列处理，实际延迟取决于队列和源站。

小程序源模式文案、刷新联动及中英日显示已同步修改，小程序编译包单独交付；本服务器包不会自动替你上传或发布微信小程序。旧版请求仍兼容，但显示旧“迁移”文案时需更新小程序。

## 图片上传与素材选择

首页封面、养护项目、品牌产品、调理师照片、门店封面、门店及空间相册均支持直接上传和素材选择。上传成功即写入素材库并自动回填当前字段；仍需保存业务资料，品牌草稿仍需发布。上传期间禁止提前保存。支持 JPG/PNG/WebP、单张5MB，相册每批20张。保留旧路径，不删除素材，不修改其他门店。

门店上传归本店，总部维护具体对象时按其所属门店上传；品牌图片为公共素材。素材查看与上传沿用现有独立权限。本功能不新增迁移，现有 V20 数据库不重复初始化。

详见 docs/图片上传与素材选择.md。图片上传本身不影响小程序；本次酷鼠查询文案及刷新联动需要更新小程序。

## 新后台设置

进入 https://mp-admin.hetuonian.cn/admin 的“服务号自动回复”。总部管理员默认获得权限；自定义总部角色需在“角色与权限”授予查看/维护服务号自动回复。门店角色不能配置全局服务号回复。

配置总开关、欢迎语、规则、未匹配回复，用“测试回复”先看结果，再保存。新规则从下一条收到的消息开始生效。原欢迎语保留，默认不添加其他规则或开启未匹配回复，不会群发。酷鼠旧规则不会自动迁移，请将需要的文案填入后台。

当前需引导咨询门店时，在“会员余额回复 → 余额处理方式”选择“回复咨询门店”并填写文案。余额文字指令与 MEMBER_BALANCE 菜单都只回复该文案，不查询账户；此设置独立于普通自动回复总开关，不改变现有账户或绑定。以后切回“自动查询会员余额”即可恢复原查询。旧版本未保存过此项时沿用自动查询；旧页面保存其他内容不会重置已选的余额方式。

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

本地 Java 全量 {tests['tests']} 项测试通过，失败/错误/跳过为0，包含素材上传4项、自动回复16项、升级保留2项和会员余额18项回归及酷鼠模式11项隔离集成测试。后台 TypeScript/Vite 构建通过；自动回复 {len(checked['service-auto-replies']['checks'])} 组浏览器检查和服务号菜单 {len(checked['wechat-menu']['checks'])} 组回归通过；包括320/390/768/1366布局、未保存预览、权限、版本冲突、加密签名、重试去重及余额处理方式切换。图片专项 {len(checked['asset-images']['checks'])} 组及多行编辑器 {len(checked['list-editors']['checks'])} 组浏览器检查通过。更新脚本测试见 validation/updater-tests.txt。

多端回归覆盖 {len(responsive['viewports'])} 种窗口尺寸、{len(responsive['results'])} 个页面/状态检查，包含预约弹窗、门店与内容编辑、客户与角色弹窗、客服、通知及素材模块，无页面水平溢出或浏览器异常。

未执行线上部署、生产 Docker 运行、真实酷鼠联调或真实微信送达测试；源码未自动提交推送。

Admin index SHA256: {build_sha}
Java JAR SHA256: {jar_sha}
'''.encode('utf-8')
    if args.daily:
        payload['update-daily.py'] = (ROOT / 'deploy/unified/update-daily.py').read_bytes().replace(b'\r\n', b'\n')
        payload['update-daily.sh'] = b'#!/usr/bin/env bash\nset -euo pipefail\nYHT_PACKAGE_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)\nexec python3 -B "$YHT_PACKAGE_DIR/update-daily.py" "$@"\n'
        run = subprocess.run([sys.executable, '-B', '-X', 'utf8', str(ROOT / 'tools/test_daily_sync_update.py')], cwd=ROOT, capture_output=True, encoding='utf-8')
        require(run.returncode == 0, run.stdout + run.stderr)
        payload['validation/daily-updater-tests.txt'] = (run.stdout + run.stderr).encode('utf-8')
        scroll_report = json.loads((ROOT / 'backups/consumption-scroll/result.json').read_bytes())
        require(scroll_report.get('status') == 'passed' and scroll_report.get('builtIndexSha256') == build_sha and scroll_report.get('liveApisUsed') is False,
                'Current consumption scroll verification required')
        payload['validation/consumption-scroll.json'] = (ROOT / 'backups/consumption-scroll/result.json').read_bytes()
        summary = json.loads(payload['validation/summary.json'])
        summary.update(miniprogramChangedByThisUpdate=False, automaticDailySync=True, dailyTime='03:00', timezone='Asia/Shanghai', newMigrationInThisChange=False)
        payload['validation/summary.json'] = json_bytes(summary)
        payload['README.md'] = (ROOT / 'docs/会员每日自动同步.md').read_text(encoding='utf-8').replace('@RELEASE@', release).replace('@BACKEND_TESTS@', str(tests['tests'])).encode('utf-8')
    if args.scheduling:
        path = ROOT / 'backups/store-scheduling/result.json'
        report = json.loads(path.read_bytes())
        require(report.get('status') == 'passed' and report.get('builtIndexSha256') == build_sha
                and report.get('liveApisUsed') is False and report.get('errors') == [] and report.get('unknown') == [],
                'Current store scheduling browser verification required')
        require(path.stat().st_mtime >= build.stat().st_mtime and len(report.get('sizes', [])) >= 12,
                'Store scheduling responsive verification is stale or incomplete')
        payload['validation/store-scheduling.json'] = path.read_bytes()
        path = backend / 'target-api/surefire-reports/TEST-com.yuwatang.reservation.StoreScheduleIntegrationTest.xml'
        suite = ET.parse(path).getroot()
        require(int(suite.attrib['tests']) >= 21 and all(int(suite.attrib.get(k, 0)) == 0 for k in ('failures', 'errors', 'skipped')),
                'Store scheduling integration tests must pass')
        require(path.stat().st_mtime >= max(p.stat().st_mtime for p in (backend / 'src').rglob('*') if p.is_file()),
                'Store scheduling tests predate sources')
        payload['validation/StoreScheduleIntegrationTest.xml'] = path.read_bytes()
        for name in ('overrides-1440x960', 'rules-1440x960', 'overrides-390x844', 'rules-390x844'):
            payload[f'preview/{name}.png'] = (ROOT / f'backups/store-scheduling/{name}.png').read_bytes()
        summary = json.loads(payload['validation/summary.json'])
        summary.update(storeScheduleDeleteAndEdit=True, storeScheduleConflictsValidated=True, scheduleResponsivePanels=len(report['sizes']), newMigration=None)
        payload['validation/summary.json'] = json_bytes(summary)
        daily_readme = payload['README.md']
        payload['docs/会员每日自动同步.md'] = daily_readme
        payload['README.md'] = (ROOT / 'docs/门店预约规则与临时安排.md').read_text(encoding='utf-8').replace('@RELEASE@', release).replace('@BACKEND_TESTS@', str(tests['tests'])).encode('utf-8')
    if args.fast_member_query:
        path = ROOT / 'backups/member-query-speed/result.json'
        report = json.loads(path.read_bytes())
        require(report.get('status') == 'passed' and report.get('builtIndexSha256') == build_sha
                and report.get('liveApisUsed') is False and report.get('errors') == [] and report.get('unknown') == []
                and len(report.get('checks', [])) >= 4 and path.stat().st_mtime >= build.stat().st_mtime,
                'Current first-query polling and snapshot preservation verification required')
        payload['validation/member-query-speed.json'] = path.read_bytes()
        transport_path = ROOT / 'backups/member-query-speed/transport-fixture.json'
        transport = json.loads(transport_path.read_bytes())
        require(transport.get('status') == 'passed' and transport.get('realPlaywrightTransport') is True
                and transport.get('liveApisUsed') is False and transport.get('sourceMutations') == 0
                and transport.get('getRequests') == 10 and transport.get('stateUnchanged') is True,
                'Two-customer real Playwright transport fixture verification required')
        require(transport_path.stat().st_mtime >= (worker / 'worker.py').stat().st_mtime,
                'Source transport test predates worker changes')
        payload['validation/member-query-transport-fixture.json'] = transport_path.read_bytes()
        for width in ('1440', '768', '390', '320'):
            for prefix in ('wallet', 'history'):
                payload[f'preview/member-query-{prefix}-{width}.png'] = (ROOT / f'backups/member-query-speed/{prefix}-{width}.png').read_bytes()
        suite = ET.parse(backend / 'target-api/surefire-reports/TEST-com.yuwatang.reservation.Ku52DailySyncIntegrationTest.xml').getroot()
        require(int(suite.attrib['tests']) >= 15, 'First interactive lookup priority and refresh cooldown tests required')
        require(b'class MemberQuery:' in payload['member-sync/worker.py'] and b'chromium.launch' not in payload['member-sync/worker.py'], 'Fast member-query worker missing')
        require(b'OnUnitInactiveSec=5\n' in payload['member-sync/yuhetang-ku52-sync.timer'], 'Fast queue pickup timer missing')
        summary = json.loads(payload['validation/summary.json'])
        summary.update(memberQueryFastPath=True, firstQueryPriority=True, pendingUiPollSeconds=2,
                       idleQueueCheckSeconds=5, chromiumUsedBySync=False, realSourceTimingMeasured=False)
        payload['validation/summary.json'] = json_bytes(summary)
        payload['docs/门店预约规则与临时安排.md'] = payload['README.md']
        payload['README.md'] = (ROOT / 'docs/会员首次查询提速.md').read_text(encoding='utf-8').replace('@RELEASE@', release).replace('@BACKEND_TESTS@', str(tests['tests'])).encode('utf-8')
    if args.member_matching:
        path = ROOT / 'backups/member-matching/result.json'
        report = json.loads(path.read_bytes())
        require(report.get('status') == 'passed' and report.get('builtIndexSha256') == build_sha
                and report.get('liveApisUsed') is False and report.get('errors') == [] and report.get('unknown') == []
                and len(report.get('checks', [])) >= 5 and report.get('confirmRequests', 0) >= 8
                and path.stat().st_mtime >= build.stat().st_mtime, 'Current member matching browser verification required')
        payload['validation/member-matching.json'] = path.read_bytes()
        newest = max(p.stat().st_mtime for p in (backend / 'src').rglob('*') if p.is_file())
        for name, minimum in (('MemberMatchingIntegrationTest', 18), ('MemberMatchingMigrationTest', 1),
                              ('MemberPhoneTest', 3), ('CustomerProfileIntegrationTest', 10)):
            path = backend / f'target-api/surefire-reports/TEST-com.yuwatang.reservation.{name}.xml'
            suite = ET.parse(path).getroot()
            require(int(suite.attrib['tests']) >= minimum
                    and all(int(suite.attrib.get(k, 0)) == 0 for k in ('failures', 'errors', 'skipped'))
                    and path.stat().st_mtime >= newest, 'Current member matching tests required: ' + name)
            payload[f'validation/{name}.xml'] = path.read_bytes()
        for width in ('320', '390', '768', '1366'):
            payload[f'preview/member-matching-{width}.png'] = (ROOT / f'backups/member-matching/{width}-matching.png').read_bytes()
        summary = json.loads(payload['validation/summary.json'])
        summary.update(memberIdentityMatching=True, preserveExistingBusinessData=True,
                       newMigration='V21__member_identity_matching.sql', cumulativeMigrationCount=21,
                       newMigrationInThisChange=True, miniprogramChangedByThisUpdate=True, sourceCommits=commits)
        payload['validation/summary.json'] = json_bytes(summary)
        payload['docs/会员首次查询提速.md'] = payload['README.md']
        payload['README.md'] = (ROOT / 'docs/会员关联与累计部署.md').read_text(encoding='utf-8').replace('@RELEASE@', release).replace('@BACKEND_TESTS@', str(tests['tests'])).encode('utf-8')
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
