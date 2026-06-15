// src/block4_retry.js

const fs = require('fs');
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');

puppeteer.use(StealthPlugin());

const CHROME_PROFILE_TMP_ROOT = path.join(os.tmpdir(), 'my-bot-profiles');

// Các hàm bọc cơ bản từ các block trước
async function hasElement(page, xpath) {
    try {
        return await page.evaluate((xp) => {
            const result = document.evaluate(xp, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
            return !!(result && result.singleNodeValue);
        }, xpath);
    } catch (_) { return false; }
}

async function clickByXPath(page, xpath) {
    const clicked = await page.evaluate((xp) => {
        const result = document.evaluate(xp, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
        const el = result ? result.singleNodeValue : null;
        if (!el) return false;
        el.click();
        return true;
    }, xpath);
    if (!clicked) throw new Error(`Không thể tìm thấy hoặc click vào phần tử.`);
}

/**
 * 🚀 THUẬT TOÁN CORE: RETRY WITH EXPONENTIAL BACKOFF
 * Hàm này nhận vào một hành động (hàm) và tự động chạy lại nếu hàm đó ném ra lỗi.
 * * @param {Function} action - Hàm chứa các hành động Puppeteer cần thực hiện
 * @param {number} maxAttempts - Số lần thử lại tối đa
 * @param {string} label - Tên nhãn hành động để in log theo dõi
 */
async function retryWithBackoff(action, maxAttempts = 3, label = "Hành động") {
    let delay = 1000; // Thời gian chờ ban đầu là 1 giây (1000ms)

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            // Chạy hành động được giao
            return await action(); 
        } catch (error) {
            console.log(`[⚠️ Cảnh báo] ${label} thất bại lần ${attempt}/${maxAttempts}. Lý do: ${error.message}`);
            
            // Nếu đã chạm giới hạn lần thử, ném lỗi ra ngoài để luồng lớn xử lý
            if (attempt === maxAttempts) {
                throw new Error(`${label} đã thất bại hoàn toàn sau ${maxAttempts} lần thử.`);
            }

            // Tính toán thời gian lùi bước lũy thừa (Exponential Backoff)
            console.log(`[⏳ Hệ thống] Chờ ${delay / 1000} giây trước khi thử lại...`);
            await new Promise(resolve => setTimeout(resolve, delay));
            
            // Nhân đôi thời gian chờ cho lần thất bại tiếp theo (1s -> 2s -> 4s...)
            delay *= 2; 
        }
    }
}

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

        // Nút Sign up cố tình viết sai cấu trúc (thêm chữ_SAI) để ép bot phải xảy ra lỗi và kích hoạt cơ chế Retry
        const faultySignupXp = "//button[normalize-space()='Sign up_SAI']"; 

        console.log(`\n--- 🎬 BẮT ĐẦU KIỂM TRA KHẢ NĂNG CHỐNG CHỊU LỖI ---`);

        // Bọc hành động click vào trong bộ máy xử lý lỗi thông minh
        await retryWithBackoff(async () => {
            // Logic hành động thực tế nằm ở đây
            if (!(await hasElement(page, faultySignupXp))) {
                throw new Error("Không tìm thấy nút bấm trên giao diện.");
            }
            await clickByXPath(page, faultySignupXp);
        }, 3, "Bấm nút Sign up");

    } catch (err) {
        console.error(`\n[❌ KẾT CỤC CUỐI CÙNG] Bot chính thức ghi nhận lỗi toàn cục:`, err.message);
        console.log(`[📝 Ghi nhận] Đây là nơi trong file gốc họ sẽ gọi hàm appendResult() để ghi chữ 'FAILED' vào file kết quả CSV.`);
    } finally {
        await browser.close();
        if (fs.existsSync(userDataDir)) fs.rmSync(userDataDir, { recursive: true });
        console.log(`[🧹 Hệ thống] Đã dọn dẹp sạch sẽ. Trạng thái an toàn.`);
    }
}

runBot();