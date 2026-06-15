// src/block2_interaction.js

const fs = require('fs');
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');

puppeteer.use(StealthPlugin());

const CHROME_PROFILE_TMP_ROOT = path.join(os.tmpdir(), 'my-bot-profiles');

// Hàm tạo delay ngẫu nhiên (GĐ3 - Human-like delay)
function getRandomDelay(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * HÀM BỌC: KIỂM TRA PHẦN TỬ CÓ TỒN TẠI QUA XPATH KHÔNG
 */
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

/**
 * HÀM BỌC: ĐỢI PHẦN TỬ XUẤT HIỆN QUA XPATH
 */
async function waitForXPath(page, xpath, timeout = 15000) {
    const start = Date.now();
    console.log(`[🔍 Tìm kiếm] Đang chờ XPath xuất hiện: ${xpath}`);
    while (Date.now() - start < timeout) {
        if (await hasElement(page, xpath)) return true;
        await new Promise(resolve => setTimeout(resolve, 400)); // Nghỉ 0.4s rồi tìm lại
    }
    throw new Error(`Quá thời gian chờ phần tử: ${xpath}`);
}

/**
 * HÀM BỌC: CLICK PHẦN TỬ THEO CHUẨN ĐA ĐIỂM (Giống file gốc)
 * Không dùng page.click() cơ bản mà bắn sự kiện Pointer/Mouse trực tiếp vào lõi phần tử
 */
async function clickByXPath(page, xpath) {
    // Đợi ngẫu nhiên một chút trước khi click cho giống người thật hoang mang nhìn màn hình
    await new Promise(resolve => setTimeout(resolve, getRandomDelay(150, 350)));
    
    const clicked = await page.evaluate((xp) => {
        const result = document.evaluate(xp, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
        const el = result ? result.singleNodeValue : null;
        if (!el) return false;

        // Cuộn phần tử vào giữa tầm mắt nhìn
        if (typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        }
        el.focus && el.focus();

        // Giả lập trọn vẹn chu kỳ click vật lý của chuột
        const rect = el.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const eventInit = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, composed: true };

        el.dispatchEvent(new PointerEvent('pointerdown', eventInit));
        el.dispatchEvent(new MouseEvent('mousedown', eventInit));
        el.dispatchEvent(new PointerEvent('pointerup', { ...eventInit, buttons: 0 }));
        el.dispatchEvent(new MouseEvent('mouseup', { ...eventInit, buttons: 0 }));
        el.click(); // Kích hoạt sự kiện click chính thức

        return true;
    }, xpath);

    if (!clicked) throw new Error(`Không thể click vào phần tử: ${xpath}`);
    console.log(`[🎯 Click] Thành công qua XPath: ${xpath}`);
}

/**
 * HÀM BỌC: GÕ CHỮ GIẢ LẬP NGƯỜI THẬT (Human-like typing)
 * Gõ từng ký tự một và có delay ngẫu nhiên giữa các phím
 */
async function typeText(page, xpath, text) {
    // Tìm phần tử và lấy handle của nó
    const handle = await page.evaluateHandle((xp) => {
        const result = document.evaluate(xp, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
        return result ? result.singleNodeValue : null;
    }, xpath);

    // Xóa sạch ô nhập liệu trước khi gõ
    await page.evaluate((el) => {
        el.focus && el.focus();
        el.value = '';
        el.dispatchEvent(new Event('input', { bubbles: true }));
    }, handle);

    // Vòng lặp gõ từng nút một (Keyword: Human like typing)
    for (const char of String(text)) {
        await page.evaluate((el, c) => {
            el.value = el.value + c;
            // Bắn combo sự kiện bàn phím để kích hoạt các hàm kiểm tra mã độc ngầm của Meta
            el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: c }));
            el.dispatchEvent(new KeyboardEvent('keypress', { bubbles: true, key: c }));
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: c }));
        }, handle, char);

        // Delay ngẫu nhiên giữa các lần nhấn phím từ 80ms đến 160ms
        await new Promise(resolve => setTimeout(resolve, getRandomDelay(80, 160)));
    }

    // Kết thúc gõ, bỏ chọn ô
    await page.evaluate((el) => {
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.blur && el.blur();
    }, handle);

    try { await handle.dispose(); } catch (_) {}
    console.log(`[⌨️ Gõ chữ] Đã điền xong chuỗi: "${text}"`);
}

// Luồng chạy chính áp dụng các hàm bọc vào trang Meta AI
async function runBot() {
    const userDataDir = fs.mkdtempSync(path.join(CHROME_PROFILE_TMP_ROOT, 'account-'));
    const browser = await puppeteer.launch({
        headless: false,
        userDataDir,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-blink-features=AutomationControlled']
    });

    try {
        const page = await browser.newPage();
        console.log(`[🌐 Mạng] Điều hướng tới Meta AI...`);
        await page.goto('https://www.meta.ai/', { waitUntil: 'networkidle2' });

        // 1. Định vị nút "Sign up" trên trang chủ bằng XPath (lấy từ đống biến của file gốc)
        const signupButtonXp = "//button[normalize-space()='Sign up']";
        
        await waitForXPath(page, signupButtonXp);
        await clickByXPath(page, signupButtonXp);

        // Thêm đoạn dừng ngắn chờ trang chuyển hướng login load xong
        await new Promise(resolve => setTimeout(resolve, 3000));
        console.log(`[📢 Trạng thái] Đã bấm xong nút Sign up. Luồng chạy dừng tại đây để quan sát.`);

    } catch (err) {
        console.error(`[❌ Lỗi luồng]`, err.message);
    } finally {
        await browser.close();
        if (fs.existsSync(userDataDir)) fs.rmSync(userDataDir, { recursive: true });
    }
}

runBot();