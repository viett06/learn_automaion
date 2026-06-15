// ============================================================================
// src/main_bot.js
// 
// KIẾN TRÚC CHÍNH (theo tư duy đang học trong project):
// 
// - BLOCK 1: Browser Profile Isolation
//     + Mỗi tài khoản chạy trong 1 Chrome profile độc lập (userDataDir tạm)
//     + Tạo bằng os.tmpdir() + mkdtempSync
//     + Luôn xóa sạch profile sau khi xong (finally + signal handlers)
// 
// - BLOCK 2: Custom Interaction (Anti-Detection)
//     + KHÔNG dùng page.click() / page.type() thông thường
//     + Tự implement clickByXPath + typeText bằng page.evaluate + PointerEvent/MouseEvent/KeyboardEvent thật
//     + Mô phỏng hành vi người thật (random delay, scrollIntoView, focus...)
// 
// - BLOCK 3: Smart Form Handling & Human-like Input
//     + waitForAnyXPath: quét nhiều XPath cùng lúc để xử lý UI phân nhánh (Use email vs direct input)
//     + typeText: gõ từng ký tự + delay ngẫu nhiên (Block 3)
// 
// - BLOCK 4: Resilience (Chống chịu lỗi)
//     + retryWithBackoff: thử lại với exponential backoff khi gặp lỗi tạm thời
// 
// Ngoài 4 block cốt lõi còn có:
// - Data Layer: Đọc CSV streaming + Batch parallel processing (tư duy từ bot.js)
// - Proxy Layer: Hỗ trợ proxy ip:port:user:pass + page.authenticate()
// - Result Layer: Ghi kết quả ra output.csv
// - Cleanup Layer: Dọn tmp profile ngay cả khi process bị kill (SIGINT, exit...)
// 
// File này là phiên bản "hợp nhất" (consolidated) từ các block riêng lẻ trong src/block*.js
// ============================================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const csv = require('csv-parser');
const config = require('./config');

// [BLOCK 1] Kích hoạt Stealth Plugin để giảm dấu vết automation
puppeteer.use(StealthPlugin());

// ============================================================================
// [BLOCK 1] CẤU HÌNH HỆ THỐNG - Profile Isolation Root
// ============================================================================
const CHROME_PROFILE_TMP_ROOT = path.join(os.tmpdir(), 'meta-bot-final-profiles');

// Tập hợp theo dõi các profile đang active (dùng cho emergency cleanup khi process die)
const ACTIVE_PROFILE_DIRS = new Set();

// ============================================================================
// XPATHS - Định nghĩa selector dùng cho Block 3 (Smart Form Handling)
// ============================================================================
const XPATHS = {
    // Nút Sign up ở trang chủ meta.ai
    signupButton: "//button[normalize-space()='Sign up']",

    // Nút trung gian "Use email" (Meta đôi khi bắt phải bấm trước khi hiện ô email)
    useEmailButton: "//div[@role='button'][contains(translate(text(), 'EMAIL', 'email'), 'email')]",

    // Các biến thể ô nhập email (Meta thay đổi tùy phiên bản / A/B test)
    emailInputs: [
        "//input[@autocomplete='username']",
        "//input[@inputmode='email']",
        "//input[@type='email']",
        "//input[@name='email']"
    ],

    // Nút Continue sau khi điền email
    continueButton: "//div[@role='button'][.//span[text()='Continue']]"
};

// ============================================================================
// [BLOCK 2 + BLOCK 3] TIỆN ÍCH CƠ BẢN & GIẢ LẬP HÀNH VI NGƯỜI THẬT
// ============================================================================

// Delay cơ bản (dùng để chèn nhịp nghỉ tự nhiên)
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// Tạo delay ngẫu nhiên (rất quan trọng cho Block 2 & 3 để trông giống người thật)
const getRandomDelay = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

// [BLOCK 3] Kiểm tra nhanh một XPath có tồn tại trên trang hay không (không chờ)
async function hasElement(page, xpath) {
    try {
        return await page.evaluate((xp) => {
            const result = document.evaluate(xp, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
            return !!(result && result.singleNodeValue);
        }, xpath);
    } catch (_) { return false; }
}

// [BLOCK 3] Chờ cho đến khi BẤT KỲ XPath nào trong danh sách xuất hiện
// => Dùng để xử lý UI phân nhánh (ví dụ: có khi hiện "Use email", có khi hiện ô input luôn)
async function waitForAnyXPath(page, xpaths, timeout = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        for (const xp of xpaths) {
            if (await hasElement(page, xp)) return xp;
        }
        await delay(400);
    }
    throw new Error(`Timeout quét giao diện. Không tìm thấy phần tử nào trong danh sách.`);
}

// ============================================================================
// [BLOCK 2] CUSTOM CLICK - Mô phỏng click chuột thật (không dùng page.click())
// ============================================================================
// Lý do: page.click() dễ bị phát hiện là bot. 
// Chúng ta dispatch đầy đủ chuỗi sự kiện Pointer + Mouse như người thật dùng chuột.
async function clickByXPath(page, xpath) {
    await delay(getRandomDelay(200, 400)); // Nhịp nghỉ tự nhiên trước khi click (human-like)

    const clicked = await page.evaluate((xp) => {
        const result = document.evaluate(xp, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
        const el = result ? result.singleNodeValue : null;
        if (!el) return false;

        // Cuộn phần tử vào giữa màn hình
        if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center', inline: 'center' });
        el.focus && el.focus();

        // === BLOCK 2: Kích hoạt chuỗi sự kiện phần cứng giả lập ===
        const rect = el.getBoundingClientRect();
        const eventInit = { 
            bubbles: true, 
            cancelable: true, 
            clientX: rect.left + rect.width/2, 
            clientY: rect.top + rect.height/2, 
            button: 0, 
            composed: true 
        };

        el.dispatchEvent(new PointerEvent('pointerdown', eventInit));
        el.dispatchEvent(new MouseEvent('mousedown', eventInit));
        el.dispatchEvent(new PointerEvent('pointerup', { ...eventInit, buttons: 0 }));
        el.dispatchEvent(new MouseEvent('mouseup', { ...eventInit, buttons: 0 }));
        el.click(); // Kích hoạt click thật sự

        return true;
    }, xpath);

    if (!clicked) throw new Error(`Lỗi click phần tử tại XPath: ${xpath}`);
}

// ============================================================================
// [BLOCK 3] CUSTOM TYPE - Gõ chữ giống người thật (human-like typing)
// ============================================================================
async function typeText(page, xpath, text) {
    const handle = await page.evaluateHandle((xp) => {
        const result = document.evaluate(xp, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
        return result ? result.singleNodeValue : null;
    }, xpath);

    // Xóa sạch ô trước khi gõ
    await page.evaluate((el) => {
        el.focus && el.focus();
        el.value = '';
        el.dispatchEvent(new Event('input', { bubbles: true }));
    }, handle);

    // Gõ từng ký tự một + delay ngẫu nhiên (đây là kỹ thuật cốt lõi của Block 3)
    for (const char of String(text)) {
        await page.evaluate((el, c) => {
            el.value = el.value + c;
            el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: c }));
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: c }));
        }, handle, char);

        await delay(getRandomDelay(60, 130)); // Delay giữa các phím (human variation)
    }

    // Kết thúc gõ
    await page.evaluate((el) => {
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.blur && el.blur();
    }, handle);

    try { await handle.dispose(); } catch (_) {}
}

// ============================================================================
// [BLOCK 4] QUẢN LÝ CHỐNG CHỊU LỖI - Exponential Backoff Retry
// ============================================================================
// Khi một hành động quan trọng thất bại (ví dụ: không thấy nút Sign up), 
// không fail ngay mà thử lại với thời gian chờ tăng dần (1.5s → 3s → 6s...)
async function retryWithBackoff(action, maxAttempts = 3, label = "Hành động") {
    let currentDelay = 1500; 

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            return await action();
        } catch (error) {
            console.log(`[⚠️ Thử lại] ${label} thất bại lần ${attempt}/${maxAttempts}: ${error.message}`);

            if (attempt === maxAttempts) throw error;

            console.log(`[⏳ Backoff] Đang lùi bước, tạm dừng ${currentDelay / 1000}s...`);
            await delay(currentDelay);
            currentDelay *= 2; // Exponential backoff
        }
    }
}

// ============================================================================
// TIỆN ÍCH XỬ LÝ PROXY (Hỗ trợ format phổ biến trong file CSV của project)
// ============================================================================
// Hỗ trợ: "ip:port:user:pass", "user:pass@ip:port", hoặc chỉ "ip:port"
// Sau này dùng kết hợp với --proxy-server + page.authenticate() (Block 1 + thực tế)
function parseProxy(proxyStr) {
    if (!proxyStr || typeof proxyStr !== 'string') return null;
    const str = proxyStr.trim();
    if (!str) return null;

    let hostPort = '';
    let username = '';
    let password = '';

    const colonParts = str.split(':');

    // Format hay gặp: 160.25.235.4:8111:username:password
    if (colonParts.length >= 2 && /^\d{1,3}(\.\d{1,3}){3}$/.test(colonParts[0])) {
        hostPort = `${colonParts[0]}:${colonParts[1]}`;
        if (colonParts.length >= 4) {
            username = colonParts[2];
            password = colonParts.slice(3).join(':'); // phòng pass có dấu :
        }
    }
    // Format: user:pass@ip:port
    else if (str.includes('@')) {
        const [creds, hp] = str.split('@');
        hostPort = hp;
        const [u, p = ''] = creds.split(':');
        username = u;
        password = p;
    }
    // Chỉ host:port
    else if (colonParts.length === 2 && /^\d{1,3}(\.\d{1,3}){3}$/.test(colonParts[0])) {
        hostPort = str;
    }
    else {
        hostPort = str; // fallback
    }

    if (!hostPort) return null;

    return {
        proxyServer: hostPort,
        username,
        password
    };
}

// ============================================================================
// [ORCHESTRATOR] LUỒNG CHÍNH CHO MỘT TÀI KHOẢN
// Kết hợp tất cả 4 Block + xử lý Proxy + Fallback logic
// ============================================================================
async function processAccount(account) {
    // Hỗ trợ cả legacy (truyền string email) lẫn account object từ CSV
    const accountObj = typeof account === 'string' 
        ? { username: account, password: '', proxy: '' } 
        : account;
    const accountEmail = accountObj.username || accountObj.email || '';
    const accountProxy = (accountObj.proxy || '').trim();

    const proxyConfig = parseProxy(accountProxy);

    console.log(`\n==================================================`);
    console.log(`🚀 KHỞI ĐỘNG LUỒNG: Xử lý tài khoản [${accountEmail}]`);
    if (proxyConfig) {
        const authInfo = proxyConfig.username ? ` (auth: ${proxyConfig.username})` : '';
        console.log(`[🌐 Proxy] Áp dụng: ${proxyConfig.proxyServer}${authInfo}`);
    } else if (accountProxy) {
        console.log(`[🌐 Proxy] ⚠️ Bỏ qua proxy không parse được, chạy direct: ${accountProxy}`);
    }
    console.log(`==================================================`);

    // Lấy config headless từ config.js (Block 1 + cấu hình tập trung)
    const effectiveHeadless = (config.puppeteer && typeof config.puppeteer.headless !== 'undefined')
        ? config.puppeteer.headless
        : false;

    // -----------------------------------------------------------------------
    // runOneAttempt: Đơn vị thực thi nhỏ nhất (một lần chạy trình duyệt)
    // - Tạo profile mới (Block 1)
    // - Launch Chrome + apply proxy đúng cách
    // - Thực thi toàn bộ flow Meta AI (kết hợp Block 2 + 3 + 4)
    // - Luôn dọn profile trong finally
    // -----------------------------------------------------------------------
    async function runOneAttempt(currentProxyConfig, label) {
        // [BLOCK 1] Đảm bảo thư mục gốc tồn tại
        if (!fs.existsSync(CHROME_PROFILE_TMP_ROOT)) {
            fs.mkdirSync(CHROME_PROFILE_TMP_ROOT, { recursive: true });
            console.log(`[📁 Hệ thống] Đã tạo thư mục gốc profiles: ${CHROME_PROFILE_TMP_ROOT}`);
        }

        // [BLOCK 1] Tạo profile Chrome độc lập cho attempt này
        // Mỗi lần gọi runOneAttempt = một profile mới hoàn toàn (kể cả khi fallback)
        const attemptDir = fs.mkdtempSync(path.join(CHROME_PROFILE_TMP_ROOT, 'meta-acc-'));
        ACTIVE_PROFILE_DIRS.add(attemptDir);
        console.log(`[📁 Profile] ${label} → ${attemptDir}`);

        const attemptBaseArgs = (config.puppeteer && config.puppeteer.args) ? [...config.puppeteer.args] : [];
        const attemptLaunchArgs = [
            ...attemptBaseArgs,
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-blink-features=AutomationControlled',
            '--lang=en-US'
        ].filter((v, i, a) => a.indexOf(v) === i);

        if (currentProxyConfig && currentProxyConfig.proxyServer) {
            attemptLaunchArgs.push(`--proxy-server=http://${currentProxyConfig.proxyServer}`);
        }

        let br = null;
        let attemptSuccess = false;
        let reachedForm = false;   // dùng để quyết định có nên fallback không

        try {
            // [BLOCK 1] Launch Chrome với userDataDir riêng + các flag tàng hình
            br = await puppeteer.launch({
                headless: effectiveHeadless,
                userDataDir: attemptDir,
                args: attemptLaunchArgs
            });

            const page = await br.newPage();
            await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-US,en;q=0.9' });

            // Xử lý proxy authentication (nếu proxy có user/pass)
            if (currentProxyConfig && currentProxyConfig.username) {
                try {
                    await page.authenticate({
                        username: currentProxyConfig.username,
                        password: currentProxyConfig.password || ''
                    });
                    console.log(`[🔐 Proxy] (${label}) Đã authenticate`);
                } catch (e) {
                    console.log(`[⚠️ Proxy] (${label}) Authenticate lỗi: ${e.message}`);
                }
            }

            // === BẮT ĐẦU THỰC THI FLOW (Kết hợp Block 2 + 3 + 4) ===
            console.log(`[🌐 Mạng] (${label}) Đang điều hướng tới trang chủ Meta AI...`);
            await page.goto('https://www.meta.ai/', { waitUntil: 'networkidle2', timeout: 60000 });

            reachedForm = true; // Đánh dấu đã vượt qua bước network → dùng để quyết định có fallback không

            // Bước: Bấm Sign up (bọc trong retry - Block 4)
            await retryWithBackoff(async () => {
                await waitForAnyXPath(page, [XPATHS.signupButton], 10000);
                await clickByXPath(page, XPATHS.signupButton);
            }, 3, `Bấm nút Sign up (${label})`);

            await delay(3000);

            // === BLOCK 3: Phân tích màn hình & xử lý form thông minh ===
            console.log(`[🔍 Quét Form] (${label}) Đang nhận diện cấu trúc form...`);
            const screenSpecs = [XPATHS.useEmailButton, ...XPATHS.emailInputs];
            const matchedField = await waitForAnyXPath(page, screenSpecs, 15000);

            if (matchedField === XPATHS.useEmailButton) {
                console.log(`[💡 Nhánh UI] (${label}) Phát hiện nút 'Use email' → click.`);
                await clickByXPath(page, XPATHS.useEmailButton);
                await delay(1000);
            } else {
                console.log(`[💡 Nhánh UI] (${label}) Ô nhập Email đã sẵn sàng.`);
            }

            // Điền email bằng typeText (Block 3)
            const activeInputXp = await waitForAnyXPath(page, XPATHS.emailInputs, 10000);
            await typeText(page, activeInputXp, accountEmail);

            // Bấm Continue
            await waitForAnyXPath(page, [XPATHS.continueButton], 10000);
            await clickByXPath(page, XPATHS.continueButton);

            await delay(3000);
            console.log(`[✅ Đạt mục tiêu] (${label}) ${accountEmail} vượt qua bước nhập email.`);
            attemptSuccess = true;

        } catch (err) {
            console.error(`[❌ Luồng gãy] (${label}) ${err.message}`);
        } finally {
            // [BLOCK 1] Luôn đóng browser + xóa profile, dù thành công hay thất bại
            if (br) {
                try { await br.close(); } catch (_) {}
                console.log(`[📉 Trình duyệt] (${label}) Đã đóng Chrome.`);
            }
            if (fs.existsSync(attemptDir)) {
                fs.rmSync(attemptDir, { recursive: true, force: true });
                ACTIVE_PROFILE_DIRS.delete(attemptDir);
                console.log(`[🧹 Bộ nhớ] (${label}) Đã xóa profile.`);
            }
            console.log(`[🚦 Kết thúc] (${label}) Kết quả: ${attemptSuccess ? "THÀNH CÔNG" : "THẤT BẠI"}`);
        }

        return { success: attemptSuccess, reachedForm };
    }

    // === PHẦN ĐIỀU PHỐI CHÍNH CỦA processAccount ===
    let isSuccess = false;

    // Lần 1: Chạy với proxy (nếu có)
    const firstResult = await runOneAttempt(proxyConfig, proxyConfig ? 'với proxy' : 'direct');
    isSuccess = firstResult.success;

    // Fallback logic (thực tế rất hữu ích khi test)
    if (!isSuccess && proxyConfig && !firstResult.reachedForm) {
        console.log(`\n[🔄 Fallback] Lần thử với proxy thất bại sớm (có thể do proxy) → chạy lại hoàn toàn KHÔNG DÙNG PROXY để quan sát được flow gốc (Block 2/3/4).`);
        const fb = await runOneAttempt(null, 'direct (fallback không proxy)');
        isSuccess = fb.success;
    } else if (!isSuccess && proxyConfig) {
        console.log(`[ℹ️] Proxy đã kết nối được, nhưng luồng thất bại ở bước sau (không fallback tự động).`);
    }

    console.log(`[🏁 Tổng kết tài khoản] ${accountEmail} → ${isSuccess ? "THÀNH CÔNG" : "THẤT BẠI"}`);
    return isSuccess;
}

// ============================================================================
// [DATA LAYER] GHI KẾT QUẢ (Output CSV)
// ============================================================================
// Tư duy từ bot.js + Block 4: Mỗi tài khoản sau khi xử lý xong đều được ghi lại
// (SUCCESS / FAILED) để sau này dễ review và retry những cái fail.
const OUTPUT_CSV = path.join(__dirname, '../data/output.csv');

function ensureOutputHeader() {
    let needsHeader = true;
    let existingContent = '';
    if (fs.existsSync(OUTPUT_CSV)) {
        try {
            existingContent = fs.readFileSync(OUTPUT_CSV, 'utf8');
            const head = existingContent.split('\n')[0] || '';
            if (head.includes('username') && head.includes('status')) {
                needsHeader = false;
            }
        } catch (_) {}
    }
    if (needsHeader) {
        const header = 'username,password,proxy,status,timestamp\n';
        const body = existingContent && !existingContent.startsWith('username,') 
            ? existingContent.replace(/^\n+/, '') 
            : '';
        fs.writeFileSync(OUTPUT_CSV, header + body, 'utf8');
    }
}

function appendResult(account, isSuccess) {
    ensureOutputHeader();
    const status = isSuccess ? 'SUCCESS' : 'FAILED';
    const timestamp = new Date().toISOString();
    const username = (account.username || account.email || account || '').toString();
    const password = (account.password || '').toString();
    const proxy = (account.proxy || '').toString();

    const line = `"${username.replace(/"/g, '""')}","${password.replace(/"/g, '""')}","${proxy.replace(/"/g, '""')}","${status}","${timestamp}"\n`;
    fs.appendFileSync(OUTPUT_CSV, line, 'utf8');
    console.log(`[📝 Kết quả] ${username} -> ${status} (đã append vào output.csv)`);
}

// ============================================================================
// [BATCH LAYER] ĐỌC CSV + XỬ LÝ SONG SONG THEO BATCH (theo tư duy bot.js)
// ============================================================================
// - Đọc bằng streaming (không load hết file vào RAM)
// - Chia thành các batch theo config.botSettings.batchSize
// - Trong cùng 1 batch: chạy song song (Promise.all)
// - Giữa các batch: chạy tuần tự
// - Mỗi account vẫn được cô lập hoàn toàn nhờ Block 1
async function startBatchProcessing() {
    const inputFilePath = path.join(__dirname, '../data/input.csv');
    const accounts = [];

    console.log(`[📂 Hệ thống] Đang đọc file dữ liệu từ: ${inputFilePath}`);

    return new Promise((resolve, reject) => {
        fs.createRe adStream(inputFilePath)
            .pipe(csv())
            .on('data', (row) => {
                // Làm sạch dữ liệu vì input.csv có thể bị tab lẫn dấu phẩy (copy-paste thực tế)
                let username = (row.username || row[0] || '').toString().trim();
                let password = (row.password || '').toString().trim();
                let proxy = (row.proxy || '').toString().trim();

                // Xử lý trường hợp dòng bị dính tab (email\tpassword,proxy...)
                if (username.includes('\t') || (username && !username.includes('@') && password.includes(':'))) {
                    const rawLine = Object.values(row).join(',');
                    const tokens = rawLine.split(/[\t,]+/).map(t => t.trim()).filter(Boolean);
                    if (tokens.length >= 1 && tokens[0].includes('@')) {
                        username = tokens[0];
                        // password thường là chuỗi trước khi gặp proxy (ip:port:...)
                        if (tokens[1] && !tokens[1].match(/^\d+\.\d+\.\d+\.\d+/)) {
                            password = tokens[1];
                        }
                        // Tìm proxy pattern
                        const proxyMatch = rawLine.match(/(\d{1,3}(?:\.\d{1,3}){3}:\d+:[^:,\s]+:[^,\s]+)/);
                        if (proxyMatch) proxy = proxyMatch[1];
                    }
                }

                if (username) {
                    accounts.push({ username, password, proxy });
                }
            })
            .on('end', async () => {
                console.log(`[📂 Hệ thống] Đã nạp xong danh sách. Tổng số lượng: ${accounts.length} tài khoản.`);

                if (accounts.length === 0) {
                    console.log('[⚠️] Không tìm thấy tài khoản hợp lệ trong data/input.csv');
                    return resolve();
                }

                const batchSize = (config.botSettings && config.botSettings.batchSize) || 2;

                for (let i = 0; i < accounts.length; i += batchSize) {
                    const currentBatch = accounts.slice(i, i + batchSize);
                    console.log(`\n============================`);
                    console.log(`🚀 ĐANG CHẠY BATCH MỚI (Gồm ${currentBatch.length} tài khoản) — Parallel trong batch`);
                    console.log(`============================`);

                    // Xử lý song song các account trong cùng 1 batch
                    // (Mỗi account vẫn được cô lập profile riêng nhờ Block 1)
                    const tasks = currentBatch.map(async (acc) => {
                        const isSuccess = await processAccount(acc);
                        appendResult(acc, isSuccess);
                        return { username: acc.username, success: isSuccess };
                    });

                    await Promise.all(tasks);
                }

                console.log(`\n🎉 [HOÀN THÀNH TỔNG THỂ] Bot đã xử lý xong toàn bộ danh sách hàng loạt.`);
                resolve();
            })
            .on('error', (err) => {
                console.error('[❌ Lỗi đọc CSV]', err.message);
                reject(err);
            });
    });
}

// --- 7. ENTRY POINT ---
async function main() {
    console.log(`🏁 BẮT ĐỒNG BỘ LUỒNG CHẠY BATCH AUTOMATION (theo flow project: CSV + batch parallel + profile isolation)...`);
    await startBatchProcessing();
}

// ============================================================================
// [BLOCK 1 - EXTENSION] EMERGENCY CLEANUP
// ============================================================================
// Dọn dẹp triệt để tất cả profile tạm còn sót khi process bị kill đột ngột.
// Đây là phần rất quan trọng được nhấn mạnh trong learn_flow_tool.txt.
function cleanupAllProfiles() {
    if (ACTIVE_PROFILE_DIRS.size === 0) return;

    console.log(`\n[🧹 Emergency] Phát hiện process kết thúc bất thường. Đang dọn ${ACTIVE_PROFILE_DIRS.size} profile còn lại...`);
    for (const dir of ACTIVE_PROFILE_DIRS) {
        try {
            if (fs.existsSync(dir)) {
                fs.rmSync(dir, { recursive: true, force: true });
                console.log(`[🧹 Emergency] Đã xóa: ${dir}`);
            }
        } catch (_) {}
    }
    ACTIVE_PROFILE_DIRS.clear();

    // Thử xóa luôn thư mục gốc nếu rỗng
    try {
        if (fs.existsSync(CHROME_PROFILE_TMP_ROOT)) {
            const remaining = fs.readdirSync(CHROME_PROFILE_TMP_ROOT);
            if (remaining.length === 0) {
                fs.rmdirSync(CHROME_PROFILE_TMP_ROOT);
                console.log(`[🧹 Emergency] Đã xóa thư mục gốc rỗng: ${CHROME_PROFILE_TMP_ROOT}`);
            }
        }
    } catch (_) {}
}

// Đăng ký listener cho các sự kiện thoát process (theo Block 1 isolation best practice)
process.on('SIGINT', () => {
    cleanupAllProfiles();
    process.exit(0);
});
process.on('SIGTERM', () => {
    cleanupAllProfiles();
    process.exit(0);
});
process.on('uncaughtException', (err) => {
    console.error('[💥 Uncaught]', err);
    cleanupAllProfiles();
    process.exit(1);
});
process.on('exit', () => {
    // Chạy đồng bộ lần cuối (exit event không cho phép async)
    cleanupAllProfiles();
});

// Khởi động chương trình
main();