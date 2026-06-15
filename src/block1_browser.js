// src/block1_browser.js

const fs = require('fs');
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');

// Kích hoạt Stealth để xóa các biến chống bot ngầm (GĐ3)
puppeteer.use(StealthPlugin());

// Nơi lưu trữ các thư mục Profile tạm thời của Chrome
const CHROME_PROFILE_TMP_ROOT = path.join(os.tmpdir(), 'my-bot-profiles');
// Mảng theo dõi các profile đang hoạt động để dọn dẹp khi tắt tool
const ACTIVE_PROFILE_DIRS = new Set();

/**
 * TẠO PROFILE CÔ LẬP (Giống file gốc)
 * Tạo ra một thư mục rác tạm thời để Chrome lưu Cache/Cookie riêng cho tài khoản đó
 */
function createFreshProfileDir() {
    if (!fs.existsSync(CHROME_PROFILE_TMP_ROOT)) {
        fs.mkdirSync(CHROME_PROFILE_TMP_ROOT, { recursive: true });
    }
    // Tạo thư mục con tên dạng: my-bot-profiles/account-XXXXXX
    const profileDir = fs.mkdtempSync(path.join(CHROME_PROFILE_TMP_ROOT, 'account-'));
    ACTIVE_PROFILE_DIRS.add(profileDir);
    console.log(`[📁 Profile] Đã tạo thư mục cô lập danh tính: ${profileDir}`);
    return profileDir;
}

/**
 * XÓA PROFILE KHI CHẠY XONG
 */
function removeProfileDir(dirPath) {
    if (fs.existsSync(dirPath)) {
        fs.rmSync(dirPath, { recursive: true, force: true });
        console.log(`[🧹 Dọn dẹp] Đã xóa thư mục tạm để giải phóng ổ cứng: ${dirPath}`);
        ACTIVE_PROFILE_DIRS.delete(dirPath);
    }
}

/**
 * HÀM CHẠY CHÍNH CHO MỘT TÀI KHOẢN
 */
async function runSingleAccount(accountEmail) {
    console.log(`\n====================================`);
    console.log(`🤖 Bắt đầu luồng chạy cho: ${accountEmail}`);
    
    // Bước 1: Tạo profile riêng biệt
    const userDataDir = createFreshProfileDir();

    // Bước 2: Cấu hình Arguments (Tham số ẩn danh sâu của file gốc)
    const launchOptions = {
        headless: false, // Hiện trình duyệt lên để xem
        defaultViewport: null, // Cho màn hình tự tràn ra full kích cỡ
        userDataDir: userDataDir, // Ép Chrome lưu dữ liệu vào thư mục riêng vừa tạo
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-blink-features=AutomationControlled', // Bẻ gãy tính năng phát hiện bot của Chrome
            '--lang=en-US', // Ép trình duyệt dùng tiếng Anh để đồng bộ hóa việc quét chữ (Selector)
        ]
    };

    let browser;
    try {
        // Bước 3: Khởi chạy trình duyệt với cấu hình trên
        browser = await puppeteer.launch(launchOptions);
        const page = await browser.newPage();

        // Ép HTTP Header luôn gửi ngôn ngữ tiếng Anh
        await page.setExtraHTTPHeaders({
            'Accept-Language': 'en-US,en;q=0.9'
        });

        // Điều hướng thử nghiệm tới Meta AI
        console.log(`[🌐 Mạng] Đang truy cập meta.ai...`);
        await page.goto('https://www.meta.ai/', { waitUntil: 'domcontentloaded', timeout: 60000 });
        
        console.log(`[👀 Quan sát] Giữ trình duyệt 5 giây để bạn kiểm tra...`);
        await new Promise(resolve => setTimeout(resolve, 5000));

    } catch (error) {
        console.error(`[❌ Lỗi] Thao tác thất bại:`, error.message);
    } finally {
        // Bước 4: Đóng trình duyệt và XÓA SẠCH dấu vết ổ cứng
        if (browser) {
            await browser.close();
            console.log(`[📉 Hệ thống] Đã đóng trình duyệt.`);
        }
        removeProfileDir(userDataDir);
    }
}

// Chạy thử nghiệm tuần tự 2 tài khoản giả lập để xem cơ chế tạo/xóa profile
async function main() {
    await runSingleAccount('tai_khoan_so_1@outlook.com');
    await runSingleAccount('tai_khoan_so_2@outlook.com');
    console.log(`\n[🏁] Hoàn thành Block 1!`);
}

main();