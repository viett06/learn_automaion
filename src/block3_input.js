const fs = require('fs');
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');

puppeteer.use(StealthPlugin());

const CHROME_PROFILE_TMP_ROOT = path.join(os.tmpdir(), 'my-bot-profiles');

function getRandomDelay(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

// Kế thừa các hàm bọc từ Block 2
async function hasElement(page, xpath) {
    try {
        return await page.evaluate((xp) => {
            const result = document.evaluate(xp, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
            return !!(result && result.singleNodeValue);
        }, xpath);
    } catch (_) {
        return false;
    }
}

async function waitForXPath(page, xpath, timeout = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        if (await hasElement(page, xpath)) return true;
        await new Promise(resolve => setTimeout(resolve, 400));
    }
    throw new Error(`Timeout waiting for: ${xpath}`);
}

// Hàm tìm kiếm linh hoạt: Trả về XPath nào xuất hiện đầu tiên trong danh sách ứng viên
async function waitForAnyXPath(page, xpaths, timeout = 15000) {
    const start = Date.now();
    console.log(`[🔍 Tìm kiếm] Đang quét giao diện tìm trạng thái màn hình...`);
    while (Date.now() - start < timeout) {
        for (const xp of xpaths) {
            if (await hasElement(page, xp)) return xp; // Tìm thấy thằng nào khớp là trả về ngay
        }
        await new Promise(resolve => setTimeout(resolve, 400));
    }
    throw new Error('Không nhận diện được trạng thái màn hình phù hợp.');
}

async function clickByXPath(page, xpath) {
    await new Promise(resolve => setTimeout(resolve, getRandomDelay(150, 350)));
    const clicked = await page.evaluate((xp) => {
        const result = document.evaluate(xp, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
        const el = result ? result.singleNodeValue : null;
        if (!el) return false;
        if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center', inline: 'center' });
        el.focus && el.focus();
        el.click();
        return true;
    }, xpath);
    if (!clicked) throw new Error(`Không thể click: ${xpath}`);
    console.log(`[🎯 Click] Đã bấm: ${xpath}`);
}

async function typeText(page, xpath, text) {
    const handle = await page.evaluateHandle((xp) => {
        const result = document.evaluate(xp, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
        return result ? result.singleNodeValue : null;
    }, xpath);

    await page.evaluate((el) => {
        el.focus && el.focus();
        el.value = '';
        el.dispatchEvent(new Event('input', { bubbles: true }));
    }, handle);

    // Vòng lặp gõ chữ có delay biến thiên mô phỏng tay người gõ phím
    for (const char of String(text)) {
        await page.evaluate((el, c) => {
            el.value = el.value + c;
            el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: c }));
            el.dispatchEvent(new KeyboardEvent('keypress', { bubbles: true, key: c }));
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: c }));
        }, handle, char);
        await new Promise(resolve => setTimeout(resolve, getRandomDelay(70, 150))); // Delay 70ms - 150ms mỗi phím
    }

    await page.evaluate((el) => {
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.blur && el.blur();
    }, handle);

    try { await handle.dispose(); } catch (_) {}
    console.log(`[⌨️ Gõ chữ] Đã điền xong email: "${text}"`);
}

// Lấy danh sách các XPath ứng viên từ đống hằng số cấu hình của file gốc
const USE_EMAIL_XPATH = "//div[@role='button'][contains(translate(text(), 'EMAIL', 'email'), 'email')]";
const EMAIL_INPUT_XPATHS = [
    "//input[@autocomplete='username']",
    "//input[@inputmode='email']",
    "//input[@type='email']",
    "//input[@name='email']"
];
const CONTINUE_BUTTON_XPATH = "//div[@role='button'][.//span[text()='Continue']]";

async function runBot() {
    const userDataDir = fs.mkdtempSync(path.join(CHROME_PROFILE_TMP_ROOT, 'account-'));
    const browser = await puppeteer.launch({
        headless: false,
        userDataDir,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-blink-features=AutomationControlled']
    });

    try {
        const page = await browser.newPage();
        await page.goto('https://www.meta.ai/', { waitUntil: 'networkidle2' });

        // Bước từ Block 2: Bấm Sign up
        const signupButtonXp = "//button[normalize-space()='Sign up']";
        await waitForXPath(page, signupButtonXp);
        await clickByXPath(page, signupButtonXp);
        
        await new Promise(resolve => setTimeout(resolve, 3000)); // Chờ form chuyển hướng tải xong

        // 🚀 BẮT ĐẦU LOGIC BLOCK 3: Xử lý thông minh ô nhập liệu
        console.log(`[🚦 Phân tích] Đang kiểm tra xem Meta bắt bấm "Use email" hay hiện ô nhập luôn...`);
        
        // Gom tất cả các trường hợp có thể xảy ra vào một mảng để quét
        const candidates = [USE_EMAIL_XPATH, ...EMAIL_INPUT_XPATHS];
        const matchedXPath = await waitForAnyXPath(page, candidates, 20000);

        // Phân nhánh kịch bản dựa trên phần tử tìm thấy
        if (matchedXPath === USE_EMAIL_XPATH) {
            console.log(`[💡 Nhận diện] Màn hình yêu cầu bấm nút "Use email" trước.`);
            await clickByXPath(page, USE_EMAIL_XPATH);
            await new Promise(resolve => setTimeout(resolve, 1000));
        } else {
            console.log(`[💡 Nhận diện] Ô nhập email đã hiển thị sẵn, không cần bấm nút đệm.`);
        }

        // Đợi ô nhập email xuất hiện chính thức và tiến hành gõ chữ
        const finalEmailInputXp = await waitForAnyXPath(page, EMAIL_INPUT_XPATHS, 10000);
        
        // Thử nghiệm điền một email giả lập bằng tốc độ người thật
        const testEmail = `automation_test_${getRandomDelay(100, 999)}@outlook.com`;
        await typeText(page, finalEmailInputXp, testEmail);

        // Chờ nút Continue (Tiếp tục) sáng lên và click để chuyển trang
        await waitForXPath(page, CONTINUE_BUTTON_XPATH);
        await clickByXPath(page, CONTINUE_BUTTON_XPATH);

        console.log(`[📢 Trạng thái] Đã điền email và bấm Continue thành công! Luồng dừng để bạn quan sát.`);
        await new Promise(resolve => setTimeout(resolve, 5000));

    } catch (err) {
        console.error(`[❌ Lỗi luồng]`, err.message);
    } finally {
        await browser.close();
        if (fs.existsSync(userDataDir)) fs.rmSync(userDataDir, { recursive: true });
    }
}

runBot();