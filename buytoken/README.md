# buytoken - 兑换码购买小站

基于 OnePay 收银台 + NewAPI 兑换码实现的兑换码销售系统。

## 访问地址

- 🌐 **https://buytoken.clawos.cc**（生产环境，SSL 使用 regou.app 证书）
- 🔧 本地开发：`http://127.0.0.1:26450`

## 系统架构

```
用户浏览器
    │
    ├─→ [选购产品] ──→ POST /api/create-order ──→ OnePay 收银台
    │                                                       │
    │                          ◄─── 支付完成 ◄──────────────┘
    │
    └─→ 轮询 GET /api/check/:orderId
              │
              ├─ 未支付 → 继续轮询
              └─ 已支付 → GET /api/order/:orderId
                         ├─→ 确认订单已支付
                         ├─→ 从 NewAPI 取现有兑换码
                         └─→ 无库存时自动创建一张新兑换码 ──→ 展示给用户
```

## 服务信息

| 项目 | 值 |
|------|-----|
| 域名 | `buytoken.clawos.cc` |
| 后端端口 | `26450` |
| 服务器 | `root@clawos.cc` |
| SSH Key | `~/code/clawos/ssh/id_ed25519_1panel` |
| 进程管理 | PM2 (`buytoken`) |
| Nginx | Docker 容器 `1Panel-openresty-IZie` |

## 一键部署

```bash
cd ~/code/clawos
bun run scripts/deploy_buytoken.ts
```

### 分步部署

```bash
# 1. 打包上传
cd ~/code/clawos
tar czf /tmp/buytoken-deploy.tar.gz --exclude='.git' --exclude='node_modules' -C buytoken .
scp -i ssh/id_ed25519_1panel -o StrictHostKeyChecking=no /tmp/buytoken-deploy.tar.gz root@clawos.cc:/root/

# 2. 服务器解压安装
ssh -i ssh/id_ed25519_1panel -o StrictHostKeyChecking=no root@clawos.cc
export PATH="$HOME/.bun/bin:$PATH"
cd /root/buytoken
bun install
pm2 start ecosystem.config.json

# 3. 配置 Nginx（Docker 内）
# 创建目录
docker exec 1Panel-openresty-IZie mkdir -p /www/sites/buytoken.clawos.cc/{proxy,ssl,log}
# 复制 SSL 证书
docker exec 1Panel-openresty-IZie sh -c "cp /www/sites/regou.app/ssl/fullchain.pem /www/sites/buytoken.clawos.cc/ssl/ && cp /www/sites/regou.app/ssl/privkey.pem /www/sites/buytoken.clawos.cc/ssl/"
# 创建站点配置（参考 deploy_buytoken.ts）
# 重载 nginx
docker exec 1Panel-openresty-IZie nginx -t && docker exec 1Panel-openresty-IZie nginx -s reload
```

## PM2 管理

```bash
# 查看状态
ssh -i ssh/id_ed25519_1panel root@clawos.cc "pm2 list buytoken"

# 重启
ssh -i ssh/id_ed25519_1panel root@clawos.cc "pm2 restart buytoken"

# 查看日志
ssh -i ssh/id_ed25519_1panel root@clawos.cc "pm2 logs buytoken --lines 50"
```

## 环境变量

| 变量 | 值 | 说明 |
|------|-----|------|
| `PORT` | `26450` | 服务端口 |
| `NODE_ENV` | `production` | 生产模式 |
| `BASE_URL` | `https://buytoken.clawos.cc` | 访问基础 URL |
| `ONEPAY_NOTIFY_URL` | `https://buytoken.clawos.cc/api/notify` | OnePay 回调 |
| `NEWAPI_ACCESS_TOKEN` | 在 `.env` 中配置 | NewAPI 令牌 |
| `NEWAPI_USER_ID` | `1` | NewAPI 用户 ID |
| `BUYTOKEN_DATA_FILE` | `./data/orders.json` | 订单与兑换码分配持久化文件 |
| `BUYTOKEN_PRODUCT_RULES` | 可选 JSON | 当上游兑换码名称或 quota 与商品面值不一致时的映射规则 |
| `BUYTOKEN_PRODUCT_CREATE_RULES` | 可选 JSON | 当上游没有匹配库存时，按商品 ID 自动创建新兑换码 |

## API 接口

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/` | 购买页面 |
| `GET` | `/health` | 健康检查 |
| `GET` | `/api/products` | 产品列表 |
| `POST` | `/api/create-order` | 创建支付订单 |
| `GET` | `/api/check/:orderId` | 轮询支付结果 |
| `GET` | `/api/order/:orderId` | 查询已支付订单的兑换码 |
| `POST` | `/api/notify` | OnePay 回调通知 |

## OnePay 集成

文档：https://onepay.minapp.xin/llms.txt

关键流程：
1. `POST /api/create-order` 创建订单 → 获取 `paymentUrl`
2. 跳转用户到 `paymentUrl` 收银台
3. OnePay `POST` 到 `notifyUrl`（支付成功通知）
4. 前端轮询 `GET /api/check/:orderId` 直到 `status: true`

## NewAPI 兑换码

- Base URL：`https://token.minapp.xin`
- 接口：`GET /api/redemption/`
- 鉴权：`Authorization: Bearer <access_token>`
- 用户头：`New-Api-User: <user_id>`
- 说明：服务端会按商品面额筛选兑换码；若没有匹配库存且已配置创建规则，则自动创建一张新兑换码，并把订单与兑换码分配结果持久化到 `BUYTOKEN_DATA_FILE`

### 上游映射规则

如果 NewAPI 返回的 `name` 或 `quota` 不是站内商品面值，可以在 `.env` 中配置：

```env
BUYTOKEN_PRODUCT_RULES={"token-100":{"names":["杰哥会员体验卡"],"rawQuotas":[50000000]}}
```

规则按商品 ID 生效，支持：
- `names`: 上游兑换码名称列表
- `rawQuotas`: 上游原始 `quota` 列表

### 自动创建规则

如果你不想手工补库存，可以在 `.env` 中配置：

```env
BUYTOKEN_PRODUCT_CREATE_RULES={"token-0.1":{"name":"0.1元 兑换码","rawQuota":50000},"token-10":{"name":"10元 兑换码","rawQuota":5000000},"token-30":{"name":"30元 兑换码","rawQuota":15000000},"token-50":{"name":"50元 兑换码","rawQuota":25000000},"token-100":{"name":"100元 兑换码","rawQuota":50000000},"token-500":{"name":"500元 兑换码","rawQuota":250000000}}
```

规则按商品 ID 生效，支持：
- `name`: 创建到上游时使用的兑换码名称
- `rawQuota`: 创建到上游时使用的原始 `quota`

## 产品配置

编辑 `src/lib/products.ts` 中的 `PRODUCTS` 数组。

## SSL 证书

当前使用 `regou.app` 的证书（通配符或共享证书）。如需独立证书，通过 Let's Encrypt 申请：

```bash
docker exec 1Panel-openresty-IZie certbot --nginx -d buytoken.clawos.cc
```

## buytoken.minapp.xin 独立购买站

目标服务器通过 OpenResty 转发到独立的 Bun 服务。应用部署在 `/data/buytoken-minapp/app`，systemd 单元和站点配置见 `buytoken/deploy/`。商品使用该目录中的 `minapp-products.json`。证书由目标服务器的 acme.sh 续期。

在仅 root 可读的 `/data/buytoken-minapp/service.env` 中配置 `NEWAPI_ACCESS_TOKEN`、`NEWAPI_USER_ID` 和 `BUYTOKEN_PRODUCT_CREATE_RULES`。开户商品均需配置对应的 `rawQuota`。新站只为本地已记录且通过 OnePay 确认金额的订单发码，分配记录保存在 `/var/lib/buytoken-minapp/orders.json`。
