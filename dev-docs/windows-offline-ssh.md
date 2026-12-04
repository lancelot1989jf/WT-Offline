# Windows 离线副本 SSH

## 连接

从开发 Mac 使用本机 SSH 配置中的 `wtoffline-win` 别名。连接配置和加密私钥分别保存在 `~/.ssh/wtoffline-windows.conf` 和 `~/.ssh/wtoffline_windows_ed25519`，私钥口令保存在当前用户的 macOS 钥匙串。

```sh
ssh -F ~/.ssh/wtoffline-windows.conf -o BatchMode=yes wtoffline-win hostname
ssh-keygen -lf ~/.ssh/wtoffline_windows_ed25519.pub
```

| 核对项 | Ed25519 指纹 |
| --- | --- |
| Mac 专用公钥 `wtoffline-windows` | `SHA256:lDKdM2SyQaP2gp5kV+2OfOBhonilaC4HQ2eqMSaHDs0` |
| Mac 已固定的 Windows 主机公钥 | `SHA256:EMWnV7HO8MqC4ALcG2LoJnIjUvAisnIrIPKX74m5tbY` |

别名通过 Windows 的 `.local` 主机名解析当前 IPv4 地址，并严格校验保存在 `~/.ssh/wtoffline-windows-known_hosts` 的主机公钥。Windows 重装或主机名变化时，先从 Windows 本机核对主机指纹。远程部署用非交互 PowerShell 或 SFTP。连接后从启动器的 `copies.json` 核对目标 `copyPath`、`stockBackupPath` 和 `gameVersion`。

## Windows 授权

此密钥使用 Windows 管理员账户现有的 `%ProgramData%\ssh\administrators_authorized_keys`。授权行在专用公钥前加上 `from="<开发 Mac 的局域网地址>",restrict`，并省略过期时间。这样允许指定来源执行远程命令和传文件，关闭端口转发和交互式终端。来源地址变化时，同步更新该授权行和已有防火墙规则的来源范围。

```powershell
Set-Service -Name sshd -StartupType Automatic
Start-Service -Name sshd
Get-Service -Name sshd | Select-Object Name, Status, StartType
```

使用 `WTOffline-SSH-From-Mac` 入站规则，限制为开发 Mac 的 IPv4 地址、指定的 Windows 以太网接口和局域网网段。这样 Windows 在同一网段内获得新的 DHCP 地址后仍可连接。授权文件的 ACL 按 Windows OpenSSH 的管理员公钥要求维护。[Microsoft OpenSSH 公钥管理](https://learn.microsoft.com/en-us/windows-server/administration/openssh/openssh_keymanagement) · [OpenSSH 授权行选项](https://man.openbsd.org/sshd#AUTHORIZED_KEYS_FILE_FORMAT)

## 撤销

在 Windows 管理员 PowerShell 中编辑上述授权文件，按公钥指纹定位并删除 `wtoffline-windows` 这一行。随后从 Mac 新建一次 SSH 连接，确认这把密钥已无法登录。

## 配置记录

2026-12-04 已生成并登记专用密钥，通过 `wtoffline-win` 实际登录 Windows，核对了主机公钥、无过期时间的授权行、限来源入站规则和 `sshd` 的自动启动设置。验收使用 Windows 的 DHCP 地址。
