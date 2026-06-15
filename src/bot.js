const fs = require('fs');
const path = require('path');
const csv = require('csv-parser');
const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');


// kích hoạt Stealth Plugin để chống bị phát hiện 
puppeteer.use(StealthPlugin());

// nạp file cấu hình từ config.js
const config = require('./config')

/**
 * Hàm xử lý tự động hóa cho từng tài khoản đơn lẻ
 * @param {Object} account - Dữ liệu một tài khoản từ file CSV
 */

async function runBotForAccount(account){
    console.log(`\n[🤖 BOT] Bắt đầu xử lý tài khoản: ${account.username}`);
    
    // Khởi tạo các tham số cấu hình trình duyệt từ file config
    const launchOptions = {
        headless: config.puppeteer.headless,
        args: [...config.puppeteer.args]
    };

    // Nếu tài khoản có cấu hình proxy trong file CSV, nạp proxy vào trình duyệt
    if (account.proxy && account.proxy.trim() !== '') {
        console.log(`[🌐 Proxy] Sử dụng IP: ${account.proxy}`);
        launchOptions.args.push(`--proxy-server=${account.proxy}`);
    }
    let browser;

    try{
        // 1. Khởi động trình duyệt Chrome
        browser = await puppeteer.launch(launchOptions);
        const page = await browser.newPage();

        // Cấu hình kích thước màn hình hiển thị
        await page.setViewport({ width: 1280, height: 720 });

        // 2. Điều khiển trình duyệt mở trang web mục tiêu
        // Ở đây lấy ví dụ là một trang đăng nhập giả lập hoặc một trang cụ thể
        console.log(`[🌐 Mạng] Đang điều hướng tới trang web...`);
        await page.goto('https://meta.ai/', { 
            waitUntil: 'networkidle2', // Đợi cho đến khi mạng không còn tải thêm dữ liệu nặng
            timeout: 30000             // Hủy nếu trang không tải xong sau 30 giây
        });
        // 3. Thực hiện hành động Auto Click cơ bản
        // Tìm nút "Đăng nhập" với ưu tiên p-text, fallback sang XPath
        console.log(`[🎯 Thao tác] Chờ nút Đăng nhập xuất hiện...`);

        const pTextSelector = '::-p-text(Đăng nhập)';
        const xpathSelector = 'xpath//button[.//span[text()=\'Đăng nhập\']]';

        try {
            await page.waitForSelector(pTextSelector, { timeout: 5000 });
            await page.click(pTextSelector);
            console.log(`[🎯 Thao tác] Đã click bằng p-text selector`);
        } catch (err) {
            console.log(`[🎯 Thao tác] p-text không tìm thấy, thử fallback XPath...`);
            await page.waitForSelector(xpathSelector, { timeout: 5000 });
            await page.click(xpathSelector);
            console.log(`[🎯 Thao tác] Đã click bằng XPath fallback`);
        }

        // Đợi 2 giây sau khi click để quan sát kết quả trang chuyển hướng
        await new Promise(resolve => setTimeout(resolve, 2000));
        console.log(`[✅ Thành công] Tài khoản ${account.username} đã hoàn thành luồng cơ bản.`);
    } catch (error) {
        console.error(`[❌ Lỗi] Có lỗi xảy ra với tài khoản ${account.username}:`, error.message);
        // Đây là nơi sau này ta sẽ tích hợp Thuật toán Retry / Backoff ở GĐ4
    } finally {
        // Đóng trình duyệt của tài khoản hiện tại để giải phóng RAM cho tài khoản tiếp theo
        if (browser) {
            await browser.close();
            console.log(`[📉 Hệ thống] Đã đóng trình duyệt của ${account.username} để giải phóng RAM.`);
        }
    }

}

/**
 * Hàm cốt lõi đọc file CSV theo dạng Stream (Batch Processing)
 */
function startBatchProcessing() {
    const inputFilePath = path.join(__dirname, '../data/input.csv');
    const accounts = [];

    console.log(`[📂 Hệ thống] Đang đọc file dữ liệu từ: ${inputFilePath}`);

    // Sử dụng luồng đọc fs.createReadStream giúp đọc file CSV từng dòng, không nạp toàn bộ file vào RAM cùng lúc
    fs.createReadStream(inputFilePath)
        .pipe(csv()) // Chuyển đổi dữ liệu thô từ CSV thành các Object trong Javascript
        .on('data', (row) => {
            // Nhặt từng dòng tài khoản đẩy vào mảng tạm thời
            accounts.push(row);
        })
        .on('end', async () => {
            console.log(`[📂 Hệ thống] Đã nạp xong danh sách. Tổng số lượng: ${accounts.length} tài khoản.`);
            
            const batchSize = config.botSettings.batchSize;
            
            // Tiến hành chia Batch để xử lý tuần tự từng cụm tài khoản
            for (let i = 0; i < accounts.length; i += batchSize) {
                const currentBatch = accounts.slice(i, i + batchSize);
                console.log(`\n============================`);
                console.log(`🚀 ĐANG CHẠY BATCH MỚI (Gồm ${currentBatch.length} tài khoản)`);
                console.log(`============================`);

                // Chạy song song các tài khoản có trong Batch hiện tại bằng Promise.all
                const tasks = currentBatch.map(account => runBotForAccount(account));
                await Promise.all(tasks); 
            }

            console.log('\n[🏁 HOÀN THÀNH] Toàn bộ danh sách CSV đã được xử lý xong!');
        });
}

// Kích hoạt chạy hệ thống
startBatchProcessing();