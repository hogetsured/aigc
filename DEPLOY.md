# 《立几智境》阿里云公网一键部署指南

## 1. 购买/领取阿里云轻量应用服务器（学生 300 元券 0 元可用）
- **机型**：轻量应用服务器 **2核 2G**（带宽选默认峰值带宽即可）
- **地域**：**华东 1（杭州）/ 华东 2（上海）/ 华北 2（北京）**（国内访问延迟低、武汉校园网秒开）
- **镜像**：系统镜像选 **`Ubuntu 24.04 LTS`**（或 `Ubuntu 22.04 LTS`）
- **时长**：1 个月（覆盖至 12 月下旬，完全覆盖 12月1日—6日 专家核验）

## 2. 放行端口（避开 80 端口未备案拦截！）
在阿里云控制台 → 你的服务器 → **防火墙 / 安全组** → 添加规则：
- 协议：`TCP`
- 端口：**`3001`**
- 授权对象：`0.0.0.0/0`
*(注：中国大陆服务器若无已备案域名，直接访问 80 端口会被拦；走 `http://公网IP:3001` 免备案立即可用！)*

## 3. 上传代码到服务器（在本地 PowerShell 一行打包并 scp 上传）
假设你的阿里云公网 IP 是 `<SERVER_IP>`：
```powershell
# 在本地 C:\Users\HOGETSURED\Desktop\aigc 执行：
git archive --format=tar.gz -o "$env:TEMP\liji-zhijing.tar.gz" HEAD
scp "$env:TEMP\liji-zhijing.tar.gz" root@<SERVER_IP>:/root/
scp .env root@<SERVER_IP>:/root/liji.env
```

## 4. 服务器端一键部署并启动守护进程
SSH 登录服务器后执行：
```bash
mkdir -p /opt/liji-zhijing
tar -xzf /root/liji-zhijing.tar.gz -C /opt/liji-zhijing
mv /root/liji.env /opt/liji-zhijing/.env
bash /opt/liji-zhijing/deploy/ubuntu-setup.sh
```

## 5. 上线自检（务必用手机 4G/5G 关代理测试！）
1. 手机打开 `http://<SERVER_IP>:3001`，确认 3D 四棱锥秒开、鸿蒙黑体与液态玻璃正常显示；
2. 点击 **建立 3D 场景** 和一次 **AI 解题辅导**，确认亮起绿灯 `AI 引擎已连接 · deepseek-flash`；
3. 确认 DeepSeek 官网账户余额充足（建议 ≥ 20 元稳撑过 12月6日）。
