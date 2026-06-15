module.exports = {
    // cấu hình điểu khiển puppeteer
    puppeteer: {
        headless: false, // Để 'false' để hiện trình duyệt lên xem bot chạy, khi chạy thật đổi thành 'true'
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--window-size=1280,720'
        ]
    },
    // Cấu hình các thông số tối ưu hành vi
    botSettings: {
        typingDelayMin: 50,  // Thời gian gõ phím tối thiểu (ms)
        typingDelayMax: 150, // Thời gian gõ phím tối đa (ms)
        batchSize: 2         // Số lượng tài khoản xử lý cùng một lúc (Batch processing)
    }
};