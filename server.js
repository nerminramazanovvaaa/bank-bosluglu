require('dotenv').config();
const express = require('express');
const { Pool } = require('pg');
const app = express();

app.use(express.json());
app.use(express.static('.'));

// Lokal PostgreSQL bağlantısı (SQLi test mühiti)
const pool = new Pool({
    user: process.env.DB_USER,
    host: process.env.DB_HOST,
    database: process.env.DB_NAME,
    password: process.env.DB_PASSWORD,
    port: Number(process.env.DB_PORT)
});

// Cədvəlləri avtomatik yoxlayaq və ya yaradaq
async function initDB() {
    try {
        // 1. İstifadəçilər cədvəli (şifrələr və kart nömrələri açıq saxlanılır)
        await pool.query(`
            CREATE TABLE IF NOT EXISTS vuln_users (
                id SERIAL PRIMARY KEY,
                name VARCHAR(100) NOT NULL,
                email VARCHAR(150) UNIQUE NOT NULL,
                password VARCHAR(255) NOT NULL,
                card_number VARCHAR(255) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);
        console.log("[DB] 'vuln_users' cədvəli uğurla yoxlanıldı / yaradıldı.");

        // 2. Tranzaksiyalar cədvəli
        await pool.query(`
            CREATE TABLE IF NOT EXISTS vuln_transactions (
                id SERIAL PRIMARY KEY,
                user_email VARCHAR(150) NOT NULL,
                card_name VARCHAR(100) NOT NULL,
                type VARCHAR(20) NOT NULL,
                description TEXT NOT NULL,
                amount NUMERIC(10, 2) NOT NULL,
                date VARCHAR(50) NOT NULL,
                card_id INTEGER,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);
        console.log("[DB] 'vuln_transactions' cədvəli uğurla yoxlanıldı / yaradıldı.");

        // 3. Kartlar cədvəli
        await pool.query(`
            CREATE TABLE IF NOT EXISTS vuln_cards (
                id SERIAL PRIMARY KEY,
                user_email VARCHAR(150) NOT NULL,
                name VARCHAR(100) NOT NULL,
                last4 VARCHAR(4) NOT NULL,
                exp VARCHAR(5) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);
        console.log("[DB] 'vuln_cards' cədvəli hazırdır.");

    } catch (err) {
        console.error("[DB XƏTASI] Cədvəllər yaradılarkən xəta baş verdi:", err);
    }
}
initDB();

// Qeydiyyat API marşrutu (qəsdən parametriksiz və hash-siz)
app.post('/api/register', async (req, res) => {
    try {
        const { name, email, password, cardNumber, cardName, cardExp } = req.body;

        const userQuery = `
            INSERT INTO vuln_users (name, email, password, card_number)
            VALUES ('${name}', '${email}', '${password}', '${cardNumber}')
            RETURNING id;
        `;
        console.log("[SQL REGISTER]:", userQuery);
        const result = await pool.query(userQuery);

        const cardQuery = `
            INSERT INTO vuln_cards (user_email, name, last4, exp)
            VALUES ('${email}', '${cardName}', '${String(cardNumber).slice(-4)}', '${cardExp}');
        `;
        console.log("[SQL REGISTER CARD]:", cardQuery);
        await pool.query(cardQuery);

        console.log(`[QEYDİYYAT] ID: ${result.rows[0].id}`);
        res.json({ success: true });
    } catch (err) {
        console.error("[XƏTA]", err);
        if (err.code === '23505') {
            return res.status(400).json({ success: false, message: "Bu e-poçt ilə artıq qeydiyyatdan keçilib!" });
        }
        res.status(500).json({ success: false, message: "Bazaya yazılarkən xəta baş verdi!" });
    }
});

// Giriş API marşrutu (qəsdən SQLi-yə açıq)
app.post('/api/login', async (req, res) => {
    try {
        const { email, password } = req.body;

        const query = `SELECT * FROM vuln_users WHERE email = '${email}' AND password = '${password}'`;
        console.log("[SQL LOGIN]:", query);

        const result = await pool.query(query);

        if (result.rows.length === 0) {
            return res.status(400).json({ success: false, message: "E-mail və ya şifrə yanlışdır!" });
        }

        const user = result.rows[0];

        console.log(`[GİRİŞ] İstifadəçi daxil oldu: ${user.email}`);
        res.json({ 
            success: true, 
            message: "Uğurla daxil oldunuz!",
            user: { name: user.name, email: user.email }
        });
    } catch (err) {
        console.error("[GİRİŞ XƏTASI]", err);
        res.status(500).json({ success: false, message: err.message || "Server xətası baş verdi!" });
    }
});

// Tranzaksiya əlavə etmək üçün API (qəsdən parametriksiz)
app.post('/api/transaction', async (req, res) => {
    try {
        const { email, cardId, cardName, type, description, amount } = req.body;

        if (!['income', 'expense'].includes(type) || !(Number(amount) > 0)) {
            return res.status(400).json({ success: false, message: "Yanlış məlumat!" });
        }

        const query = `
            INSERT INTO vuln_transactions (user_email, card_id, card_name, type, description, amount, date)
            VALUES ('${email}', ${Number(cardId)}, '${cardName}', '${type}', '${description}', ${Number(amount)}, '${new Date().toISOString()}')
            RETURNING id;
        `;
        console.log("[SQL TX INSERT]:", query);
        const result = await pool.query(query);

        console.log(`[TRANZAKSİYA] Bazaya yazıldı ID: ${result.rows[0].id}`);
        res.json({ success: true });
    } catch (err) {
        console.error("[TRANZAKSİYA XƏTASI]", err);
        res.status(500).json({ success: false, message: "Tranzaksiya yadda saxlanılmadı!" });
    }
});

// İstifadəçinin tranzaksiyalarını gətirmək üçün API (qəsdən parametriksiz)
app.get('/api/transactions/:email', async (req, res) => {
    try {
        const { email } = req.params;
        const query = `SELECT * FROM vuln_transactions WHERE user_email = '${email}' ORDER BY id DESC`;
        console.log("[SQL TX GET]:", query);
        const result = await pool.query(query);
        res.json({ success: true, transactions: result.rows });
    } catch (err) {
        console.error("[TRANZAKSİYA OXUMA XƏTASI]", err);
        res.status(500).json({ success: false, message: "Məlumatlar oxunmadı!" });
    }
});

// Kartları gətirmək üçün API (qəsdən parametriksiz)
app.get('/api/cards/:email', async (req, res) => {
    try {
        const query = `SELECT id, name, last4, exp FROM vuln_cards WHERE user_email = '${req.params.email}' ORDER BY id`;
        console.log("[SQL CARDS GET]:", query);
        const result = await pool.query(query);
        res.json({ success: true, cards: result.rows });
    } catch (err) {
        console.error("[KART OXUMA XƏTASI]", err);
        res.status(500).json({ success: false });
    }
});

// Yeni kart əlavə etmək üçün API (qəsdən parametriksiz)
app.post('/api/cards', async (req, res) => {
    try {
        const { email, name, last4, exp } = req.body;
        const query = `
            INSERT INTO vuln_cards (user_email, name, last4, exp)
            VALUES ('${email}', '${name}', '${last4}', '${exp}')
            RETURNING id;
        `;
        console.log("[SQL CARD INSERT]:", query);
        const result = await pool.query(query);
        res.json({ success: true, id: result.rows[0].id });
    } catch (err) {
        console.error("[KART YAZMA XƏTASI]", err);
        res.status(500).json({ success: false });
    }
});

// Kart silmək üçün API (qəsdən parametriksiz)
app.delete('/api/cards/:id', async (req, res) => {
    try {
        const delTxQuery = `DELETE FROM vuln_transactions WHERE card_id = ${Number(req.params.id)}`;
        const delCardQuery = `DELETE FROM vuln_cards WHERE id = ${Number(req.params.id)}`;
        console.log("[SQL CARD DELETE]:", delTxQuery, "|", delCardQuery);
        await pool.query(delTxQuery);
        await pool.query(delCardQuery);
        res.json({ success: true });
    } catch (err) {
        console.error("[KART SİLMƏ XƏTASI]", err);
        res.status(500).json({ success: false });
    }
});

app.listen(3000, () => {
    console.log("Server işləyir: http://localhost:3000");
});