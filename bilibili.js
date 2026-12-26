/**
 * Bilibili 每日自动任务
 * - 观看视频（模拟心跳刷播放量）
 * - 分享视频
 * - 投币（可选）
 */

const axios = require('axios');

// ============================================================
// 配置
// ============================================================

// 从环境变量读取 Cookie
// 优先使用完整 Cookie 字符串 BILI_COOKIE，否则用分字段拼装
const BILI_COOKIE = process.env.BILI_COOKIE || '';
const SESSDATA = process.env.SESSDATA || '';
const BILI_JCT = process.env.BILI_JCT || '';
const DEDEUSERID = process.env.DEDEUSERID || '';
const DEDENAME = process.env.DEDENAME || '';
// 风控 cookie（避免 403 账号异常，从浏览器 F12 → Application → Cookies 获取）
const BUVID3 = process.env.BUVID3 || '';
const BUVID4 = process.env.BUVID4 || '';
const B_NUT = process.env.B_NUT || '';
const BILI_UUID = process.env.BILI_UUID || '';
const FEEDLIVE = process.env.FEEDLIVE || '';

// 构建 Cookie 字符串
const cookieParts = [
  SESSDATA && `SESSDATA=${SESSDATA}`,
  BILI_JCT && `bili_jct=${BILI_JCT}`,
  DEDEUSERID && `DedeUserID=${DEDEUSERID}`,
  DEDENAME && `DedeUserName=${encodeURIComponent(DEDENAME)}`,
  BUVID3 && `buvid3=${BUVID3}`,
  BUVID4 && `buvid4=${BUVID4}`,
  B_NUT && `b_nut=${B_NUT}`,
  BILI_UUID && `_uuid=${BILI_UUID}`,
  FEEDLIVE && `feeds-live=${FEEDLIVE}`,
].filter(Boolean);

const COOKIE_STR = BILI_COOKIE || cookieParts.join('; ');

// 确保 bili_jct 可用（投币/分享需要），从完整 Cookie 中提取
const JCT = BILI_JCT || (COOKIE_STR.match(/bili_jct=([^;]+)/) || [])[1] || '';

// Cookie 字段诊断（仅显示是否配置，不泄露值）
function diagnoseCookie() {
  if (BILI_COOKIE) {
    log(`🔑 使用完整 BILI_COOKIE（长度: ${BILI_COOKIE.length} 字符）`);
    // 检查完整 Cookie 中是否包含关键字段
    const hasSessdata = /SESSDATA=/.test(BILI_COOKIE);
    const hasJct = /bili_jct=/.test(BILI_COOKIE);
    if (!hasSessdata) {
      log('⚠️  Cookie 诊断 → BILI_COOKIE 中缺少 SESSDATA 字段');
    }
    if (!hasJct) {
      log('⚠️  Cookie 诊断 → BILI_COOKIE 中缺少 bili_jct 字段（投币/分享功能需要）');
    }
    return;
  }
  
  // 使用分字段模式
  const fields = {
    SESSDATA: SESSDATA,
    bili_jct: BILI_JCT,
    DedeUserID: DEDEUSERID,
    buvid3: BUVID3,
    buvid4: BUVID4,
    b_nut: B_NUT,
    _uuid: BILI_UUID,
    feeds_live: FEEDLIVE,
  };
  const present = Object.entries(fields).filter(([,v]) => v).map(([k]) => k);
  const missing = Object.entries(fields).filter(([,v]) => !v).map(([k]) => k);
  log(`🔑 Cookie 诊断 → 已配置 [${present.join(', ')}]`);
  if (missing.length > 0) {
    log(`⚠️  Cookie 诊断 → 未配置 [${missing.join(', ')}]（建议使用完整 BILI_COOKIE 避免风控）`);
  }
}

// 推送通知（Server酱/PushPlus等，可选）
const PUSH_KEY = process.env.PUSH_KEY || '';
const PUSH_TYPE = process.env.PUSH_TYPE || ''; // serverchan / pushplus / telegram

// 投币数量（0-5，默认0不投币）
const COIN_NUM = parseInt(process.env.COIN_NUM || '0');

// 观看视频数量
const WATCH_NUM = parseInt(process.env.WATCH_NUM || '5');

// 优先观看的视频 BV号列表（为空则随机推荐视频）
const WATCH_LIST = (process.env.WATCH_LIST || '').split(',').filter(Boolean);

// ============================================================
// 通用请求配置
// ============================================================

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Referer': 'https://www.bilibili.com',
  'Origin': 'https://www.bilibili.com',
  'Cookie': COOKIE_STR,
};

const api = axios.create({
  timeout: 15000,
  headers: HEADERS,
});

// 日志收集
const logs = [];

function log(msg) {
  const time = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
  const line = `[${time}] ${msg}`;
  console.log(line);
  logs.push(line);
}

// ============================================================
// 任务函数
// ============================================================

/**
 * 获取视频信息
 */
async function getVideoInfo(bvid) {
  try {
    const res = await api.get(`https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`);
    if (res.data.code === 0) {
      return res.data.data;
    }
    // 增强错误日志：显示具体 API 返回的错误码和消息
    log(`⚠️  获取视频信息 API 返回错误: ${bvid} → code=${res.data.code}, message=${res.data.message || '未知'}`);
    return null;
  } catch (e) {
    // 增强错误日志：显示网络错误详情
    if (e.response) {
      // 服务器返回了错误状态码
      log(`⚠️  获取视频信息 HTTP 错误: ${bvid} → status=${e.response.status}, data=${JSON.stringify(e.response.data)}`);
    } else if (e.request) {
      // 请求发送但无响应
      log(`⚠️  获取视频信息网络错误: ${bvid} → 无响应 (${e.message})`);
    } else {
      // 其他错误
      log(`⚠️  获取视频信息异常: ${bvid} → ${e.message}`);
    }
    return null;
  }
}

/**
 * 获取推荐视频列表
 */
async function getRecommendVideos() {
  try {
    const res = await api.get('https://api.bilibili.com/x/web-interface/popular?ps=20&pn=1');
    if (res.data.code === 0) {
      return res.data.data.list.map(item => item.bvid);
    }
    log(`⚠️  获取热门视频 API 返回错误: code=${res.data.code}, message=${res.data.message || '未知'}`);
  } catch (e) {
    if (e.response) {
      log(`⚠️  获取热门视频 HTTP 错误: status=${e.response.status}`);
    } else {
      log(`⚠️  获取热门视频网络错误: ${e.message}`);
    }
  }

  // 备用：获取热门视频
  try {
    const res = await api.get('https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all');
    if (res.data.code === 0) {
      return res.data.data.list.slice(0, 20).map(item => item.bvid);
    }
    log(`⚠️  获取排行榜 API 返回错误: code=${res.data.code}, message=${res.data.message || '未知'}`);
  } catch (e) {
    if (e.response) {
      log(`⚠️  获取排行榜 HTTP 错误: status=${e.response.status}`);
    } else {
      log(`⚠️  获取排行榜网络错误: ${e.message}`);
    }
  }

  return [];
}

/**
 * 观看视频（发送心跳模拟播放）
 */
async function watchVideo(bvid) {
  try {
    const video = await getVideoInfo(bvid);
    if (!video) {
      log(`❌ 获取视频信息失败: ${bvid}`);
      return false;
    }

    const aid = video.aid;
    const cid = video.cid;
    const duration = video.duration; // 秒
    const title = video.title;

    log(`📺 观看视频: ${title} (${bvid}, 时长${duration}秒)`);

    // 模拟观看，发送多次心跳
    const watchDuration = Math.min(duration, 300); // 最多模拟看300秒
    const steps = Math.ceil(watchDuration / 30);

    for (let i = 0; i < steps; i++) {
      const playedTime = Math.min((i + 1) * 30, watchDuration);

      await api.post('https://api.bilibili.com/x/report/web/heartbeat', new URLSearchParams({
        aid: String(aid),
        cid: String(cid),
        played_time: String(playedTime),
        realtime: String(playedTime),
        start_ts: String(Math.floor(Date.now() / 1000) - playedTime),
        type: '3',
        dt: '2',
        play_type: i === 0 ? '1' : '0', // 1=开始, 0=继续
      }).toString(), {
        headers: {
          ...HEADERS,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      });

      // 等待2-5秒
      await sleep(randomInt(2000, 5000));
    }

    log(`✅ 观看完成: ${title}`);
    return true;
  } catch (e) {
    log(`❌ 观看视频异常: ${e.message}`);
    return false;
  }
}

/**
 * 批量观看视频
 */
async function watchVideos() {
  let bvids = [];

  // 优先使用指定视频列表
  if (WATCH_LIST.length > 0) {
    bvids = WATCH_LIST.slice(0, WATCH_NUM);
    // 如果指定视频不够，补充推荐视频
    if (bvids.length < WATCH_NUM) {
      const recommends = await getRecommendVideos();
      bvids = bvids.concat(recommends.slice(0, WATCH_NUM - bvids.length));
    }
  } else {
    // 随机推荐视频
    const recommends = await getRecommendVideos();
    bvids = recommends.slice(0, WATCH_NUM);
  }

  if (bvids.length === 0) {
    log('❌ 未获取到可观看的视频');
    return;
  }

  log(`📋 计划观看 ${bvids.length} 个视频`);

  let watched = 0;
  for (const bvid of bvids) {
    const ok = await watchVideo(bvid);
    if (ok) watched++;
    await sleep(randomInt(3000, 8000));
  }

  log(`📊 观看统计: 成功 ${watched}/${bvids.length}`);
}

/**
 * 分享视频（从推荐列表动态获取视频）
 */
async function shareVideo() {
  try {
    if (!JCT) {
      log('❌ 分享视频: 缺少 bili_jct (CSRF Token)，Cookie 中需包含 bili_jct');
      return;
    }

    // 从推荐列表获取一个有效视频
    const recommends = await getRecommendVideos();
    if (recommends.length === 0) {
      log('❌ 分享视频: 未获取到可分享的视频');
      return;
    }

    let video = null;
    for (const bvid of recommends) {
      video = await getVideoInfo(bvid);
      if (video) break;
    }

    if (!video) {
      log('❌ 分享视频: 获取视频信息失败（推荐列表所有视频均无法获取信息）');
      return;
    }

    const res = await api.post('https://api.bilibili.com/x/web-interface/share/add', new URLSearchParams({
      aid: String(video.aid),
      bvid: video.bvid,
      eab_x: '2',
      ramval: '15',
      source: 'web_normal',
      ga: '1',
      csrf: JCT,
    }).toString(), {
      headers: {
        ...HEADERS,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    });

    if (res.data.code === 0) {
      log(`✅ 分享视频成功: ${video.title}`);
    } else if (res.data.code === -403 || res.data.code === 403) {
      log(`❌ 分享视频被风控拦截: [-403] ${res.data.message}`);
      log(`💡 提示: 请在 GitHub Secrets 中补全以下字段: BUVID3, BUVID4, B_NUT, BILI_UUID`);
      log(`   获取方法: 浏览器 F12 → Application → Cookies → bilibili.com`);
      // 风控重试：等待后重新获取视频再试一次
      log('⏳ 等待 10 秒后重试...');
      await sleep(10000);
      try {
        const retryRecommends = await getRecommendVideos();
        let retryVideo = null;
        for (const bvid of retryRecommends) {
          retryVideo = await getVideoInfo(bvid);
          if (retryVideo) break;
        }
        if (retryVideo) {
          const retryRes = await api.post('https://api.bilibili.com/x/web-interface/share/add', new URLSearchParams({
            aid: String(retryVideo.aid),
            bvid: retryVideo.bvid,
            eab_x: '2',
            ramval: '15',
            source: 'web_normal',
            ga: '1',
            csrf: JCT,
          }).toString(), {
            headers: {
              ...HEADERS,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
          });
          if (retryRes.data.code === 0) {
            log(`✅ 重试分享成功: ${retryVideo.title}`);
          } else {
            log(`❌ 重试分享仍失败: [${retryRes.data.code}] ${retryRes.data.message}`);
          }
        }
      } catch (retryErr) {
        log(`❌ 重试分享异常: ${retryErr.message}`);
      }
    } else {
      log(`❌ 分享视频失败: [${res.data.code}] ${res.data.message}`);
    }
  } catch (e) {
    log(`❌ 分享视频异常: ${e.message}`);
  }
}

/**
 * 获取默认收藏夹 ID（用于三连中的"收藏"）
 */
async function getFavFolderId() {
  // 从 Cookie 中提取用户 mid（up_mid 参数需要）
  const mid = DEDEUSERID || (COOKIE_STR.match(/DedeUserID=(\d+)/) || [])[1] || '';
  const query = new URLSearchParams({ type: '2' });
  if (mid) query.set('up_mid', mid);

  try {
    const res = await api.get(`https://api.bilibili.com/x/v3/fav/folder/created/list-all?${query.toString()}`);
    if (res.data.code === 0 && res.data.data && Array.isArray(res.data.data.list) && res.data.data.list.length > 0) {
      // 优先选择"默认收藏夹"，否则取第一个
      const folders = res.data.data.list;
      const folder = folders.find(f => f.title === '默认收藏夹') || folders[0];
      const id = folder.id || folder.fid;
      log(`📁 使用收藏夹: ${folder.title} (id=${id})`);
      return String(id);
    }
    log(`⚠️ 获取收藏夹失败: code=${res.data.code}, message=${res.data.message || '未知'}`);
  } catch (e) {
    log(`⚠️ 获取收藏夹异常: ${e.message}`);
  }
  return null;
}

/**
 * 三连：对一个视频执行 点赞 + 投币(1个) + 收藏
 */
async function coinAdd() {
  if (COIN_NUM <= 0) {
    log('⏭️ 投币(三连): 未启用 (COIN_NUM=0)');
    return;
  }

  // 获取默认收藏夹（用于三连的"收藏"部分，需要 bili_jct）
  let favFolderId = null;
  if (JCT) {
    favFolderId = await getFavFolderId();
    if (!favFolderId) {
      log('⚠️ 三连-收藏跳过：未获取到收藏夹（投币+点赞不受影响）');
    }
  } else {
    log('⚠️ 三连-收藏跳过：缺少 bili_jct，无法收藏（投币+点赞不受影响）');
  }

  try {
    // 获取推荐视频作为三连目标
    const recommends = await getRecommendVideos();
    let coinCount = 0;   // 实际投币成功数
    let tripleCount = 0; // 三连（含收藏）成功数

    for (const bvid of recommends) {
      if (coinCount >= COIN_NUM) break;

      const video = await getVideoInfo(bvid);
      if (!video) continue;

      // 1) 投币 + 点赞（coin/add 的 select_like=1 会同时点赞）
      const res = await api.post('https://api.bilibili.com/x/web-interface/coin/add', new URLSearchParams({
        aid: String(video.aid),
        multiply: '1',
        select_like: '1',
        cross_domain: 'true',
        eab_x: '2',
        ramval: '15',
        source: 'web_normal',
        ga: '1',
        csrf: JCT,
      }).toString(), {
        headers: {
          ...HEADERS,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      });

      if (res.data.code === 0) {
        coinCount++;
        log(`✅ 投币+点赞成功: ${video.title}`);
      } else if (res.data.code === -111) {
        log(`❌ 投币失败(需 bili_jct): [${res.data.code}] ${res.data.message}`);
      } else {
        log(`❌ 投币失败: [${res.data.code}] ${res.data.message}`);
      }

      // 2) 收藏（三连的第三部分，需收藏夹 ID 与 bili_jct）
      if (favFolderId) {
        const favParams = new URLSearchParams({
          rid: String(video.aid),
          type: '2',
          add_media_ids: favFolderId,
          platform: 'web',
          eab_x: '1',
          ramval: '1',
          ga: '1',
          gaia_source: 'web_normal',
          csrf: JCT,
        }).toString();
        const favHeaders = {
          ...HEADERS,
          'Content-Type': 'application/x-www-form-urlencoded',
        };

        let favRes = null;
        try {
          favRes = await api.post('https://api.bilibili.com/x/v3/fav/resource/deal', favParams, { headers: favHeaders });
          // 备用接口回退：-400 时用旧版收藏接口再试一次
          if (favRes.data.code === -400) {
            log(`⚠️ 收藏主接口返回 -400，尝试备用接口...`);
            favRes = await api.post('https://api.bilibili.com/medialist/gateway/coll/resource/deal', favParams, { headers: favHeaders });
          }

          if (favRes.data.code === 0) {
            tripleCount++;
            log(`✅ 收藏成功: ${video.title}`);
          } else if (favRes.data.code === 11010 || favRes.data.code === 11011) {
            // 11010=已收藏 11011=收藏夹已满
            tripleCount++;
            log(`ℹ️ 收藏跳过(已收藏/已满): ${video.title}`);
          } else {
            log(`⚠️ 收藏失败: [${favRes.data.code}] ${favRes.data.message}`);
          }
        } catch (favErr) {
          log(`⚠️ 收藏异常: ${favErr.message}`);
        }
      }

      await sleep(randomInt(2000, 5000));
    }

    log(`📊 投币统计: 成功 ${coinCount}/${COIN_NUM}`);
    if (favFolderId) {
      log(`📊 三连统计: 投币+点赞 ${coinCount} 个，收藏 ${tripleCount} 个`);
    }
  } catch (e) {
    log(`❌ 投币(三连)异常: ${e.message}`);
  }
}

/**
 * 查询用户信息
 */
async function getUserInfo() {
  try {
    const res = await api.get('https://api.bilibili.com/x/web-interface/nav');
    if (res.data.code === 0) {
      const info = res.data.data;
      log(`👤 用户: ${info.uname} | 硬币: ${info.money} | 等级: ${info.level_info.current_level} | VIP: ${info.vipStatus ? '是' : '否'}`);
      return info;
    }
  } catch (e) {
    log(`❌ 获取用户信息异常: ${e.message}`);
  }
  return null;
}

// ============================================================
// 推送通知
// ============================================================

async function notify(title, content) {
  if (!PUSH_KEY) return;

  try {
    if (PUSH_TYPE === 'serverchan') {
      await axios.post(`https://sctapi.ftqq.com/${PUSH_KEY}.send`, {
        title,
        desp: content,
      });
    } else if (PUSH_TYPE === 'pushplus') {
      await axios.post('http://www.pushplus.plus/send', {
        token: PUSH_KEY,
        title,
        content,
        template: 'html',
      });
    } else if (PUSH_TYPE === 'telegram') {
      const [botToken, chatId] = PUSH_KEY.split('|');
      await axios.post(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        chat_id: chatId,
        text: `<b>${title}</b>\n\n${content}`,
        parse_mode: 'HTML',
      });
    }
    log('📨 通知推送成功');
  } catch (e) {
    log(`❌ 通知推送失败: ${e.message}`);
  }
}

// ============================================================
// 工具函数
// ============================================================

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

// ============================================================
// 主流程
// ============================================================

async function main() {
  log('🚀 Bilibili 每日任务开始');
  log('━━━━━━━━━━━━━━━━━━━━━━━━');

  // Cookie 诊断
  diagnoseCookie();

  if (!BILI_COOKIE && !SESSDATA) {
    log('❌ 未配置 BILI_COOKIE 或 SESSDATA，请设置 GitHub Secrets');
    log('💡 推荐使用 BILI_COOKIE（完整 Cookie 字符串），可避免风控问题');
    process.exit(1);
  }

  // 验证 Cookie 有效性
  log('🔍 验证 Cookie 有效性...');
  const userInfo = await getUserInfo();
  if (!userInfo) {
    log('❌ Cookie 无效或已过期，请重新获取并更新 Secrets');
    await notify('B站签到失败', 'Cookie 无效或已过期，请重新获取');
    process.exit(1);
  }

  log('');
  log('📋 === 观看视频 ===');
  await watchVideos();

  log('');
  log('📋 === 分享视频 ===');
  await shareVideo();

  log('');
  log('📋 === 投币 ===');
  await coinAdd();

  log('');
  log('━━━━━━━━━━━━━━━━━━━━━━━━');
  log('🏁 Bilibili 每日任务完成');

  // 查询最终用户信息
  await getUserInfo();

  // 推送通知
  await notify('Bilibili 每日任务报告', logs.join('\n'));
}

main().catch(err => {
  log(`❌ 主流程异常: ${err.message}`);
  process.exit(1);
});
