// 1. โหลด LIBRARY และตั้งค่าเริ่มต้น

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const mysql = require('mysql2');
const path = require('path');
const generatePayload = require('promptpay-qr');
const QRCode = require('qrcode');

const app = express();
const PORT = process.env.PORT || 5000;


// 2. MIDDLEWARE และโฟลเดอร์ไฟล์ static (/uploads)

app.use(cors());
app.use(express.json());
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));


// 3. เชื่อมต่อฐานข้อมูล MYSQL (kas_shop)

const db = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'kas_shop',
  waitForConnections: true,
  connectionLimit: 10
});

db.getConnection((err, connection) => {
  if (err) {
    console.error('Database connection failed:', err.message);
  } else {
    console.log('Connected to MySQL database kas_shop!');
    connection.release();
  }
});

// เช็กสถานะเซิร์ฟเวอร์เบื้องต้น
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});


// 4. ระบบสมาชิก (สมัครสมาชิก / เข้าสู่ระบบ)

app.post('/api/register', (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) {
    return res.status(400).json({ message: 'กรอกข้อมูลให้ครบนะ' });
  }

  const sql = 'INSERT INTO users (name, email, password) VALUES (?, ?, ?)';
  db.query(sql, [name, email, password], (err, result) => {
    if (err) {
      if (err.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ message: 'อีเมลนี้ถูกใช้งานแล้ว' });
      }
      return res.status(500).json({ message: 'สมัครสมาชิกไม่สำเร็จ', error: err.message });
    }
    res.status(201).json({ message: 'สมัครสมาชิกสำเร็จ', userId: result.insertId });
  });
});

app.post('/api/login', (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ message: 'กรอกอีเมลและรหัสผ่านให้ครบ' });
  }

  const sql = 'SELECT id, name, email, role FROM users WHERE email = ? AND password = ? LIMIT 1';
  db.query(sql, [email, password], (err, rows) => {
    if (err) {
      return res.status(500).json({ message: 'เข้าสู่ระบบไม่สำเร็จ', error: err.message });
    }
    if (rows.length === 0) {
      return res.status(401).json({ message: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง' });
    }
    res.json({ message: 'เข้าสู่ระบบสำเร็จ', user: rows[0] });
  });
});

function requireAdmin(req, res, next) {
  const adminUserId = req.headers['x-user-id'] || req.body?.admin_user_id || req.query?.admin_user_id;
  if (!adminUserId) {
    return res.status(401).json({ message: 'ต้องเข้าสู่ระบบแอดมินก่อนนะ' });
  }

  db.query('SELECT id, role FROM users WHERE id = ? LIMIT 1', [adminUserId], (err, rows) => {
    if (err) {
      return res.status(500).json({ message: 'ตรวจสอบสิทธิ์ไม่สำเร็จ', error: err.message });
    }
    if (rows.length === 0 || rows[0].role !== 'admin') {
      return res.status(403).json({ message: 'ไม่มีสิทธิ์เข้าใช้งานส่วนแอดมิน' });
    }
    next();
  });
}

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'admin.html'));
});


// 5. หมวดหมู่สินค้า (CATEGORIES)

app.get('/api/categories', (req, res) => {
  db.query('SELECT * FROM categories ORDER BY id ASC', (err, rows) => {
    if (err) {
      return res.status(500).json({ message: 'ดึงหมวดหมู่ไม่สำเร็จ', error: err.message });
    }
    res.json(rows);
  });
});

app.post('/api/categories', requireAdmin, (req, res) => {
  const { name } = req.body;
  if (!name) {
    return res.status(400).json({ message: 'ระบุชื่อหมวดหมู่ด้วยนะ' });
  }

  db.query('INSERT INTO categories (name) VALUES (?)', [name], (err, result) => {
    if (err) {
      return res.status(500).json({ message: 'เพิ่มหมวดหมู่ไม่สำเร็จ', error: err.message });
    }
    res.status(201).json({ message: 'เพิ่มหมวดหมู่สำเร็จ', categoryId: result.insertId });
  });
});


// 6. สินค้า (PRODUCTS)

app.get('/api/products', (req, res) => {
  const sql = `
    SELECT p.*, c.name AS category_name
    FROM products p
    LEFT JOIN categories c ON p.category_id = c.id
    ORDER BY p.id DESC
  `;
  db.query(sql, (err, rows) => {
    if (err) {
      return res.status(500).json({ message: 'ดึงรายการสินค้าไม่สำเร็จ', error: err.message });
    }
    res.json(rows);
  });
});

app.post('/api/products', requireAdmin, (req, res) => {
  const { category_id, name, price, stock, image_url } = req.body;
  if (!name || price === undefined) {
    return res.status(400).json({ message: 'กรอกชื่อสินค้าและราคาให้ครบ' });
  }

  const sql = `
    INSERT INTO products (category_id, name, price, stock, image_url)
    VALUES (?, ?, ?, ?, ?)
  `;
  db.query(
    sql,
    [category_id || null, name, Number(price), Number(stock || 0), image_url || null],
    (err, result) => {
      if (err) {
        return res.status(500).json({ message: 'เพิ่มสินค้าไม่สำเร็จ', error: err.message });
      }
      res.status(201).json({ message: 'เพิ่มสินค้าสำเร็จ', productId: result.insertId });
    }
  );
});

app.delete('/api/products/:id', requireAdmin, (req, res) => {
  const productId = Number(req.params.id);
  if (!productId) {
    return res.status(400).json({ message: 'รหัสสินค้าไม่ถูกต้อง' });
  }

  db.query('DELETE FROM products WHERE id = ?', [productId], (err, result) => {
    if (err) {
      if (err.code === 'ER_ROW_IS_REFERENCED_2') {
        return res.status(409).json({ message: 'ลบไม่ได้เพราะสินค้านี้เคยอยู่ในคำสั่งซื้อแล้ว' });
      }
      return res.status(500).json({ message: 'ลบสินค้าไม่สำเร็จ', error: err.message });
    }
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'ไม่พบสินค้านี้' });
    }
    res.json({ message: 'ลบสินค้าสำเร็จ' });
  });
});

// 7. คำสั่งซื้อและตัดสต็อก (ORDERS & ORDER_ITEMS)

app.get('/api/orders', requireAdmin, (req, res) => {
  const sql = `
    SELECT o.*, u.name AS customer_name
    FROM orders o
    LEFT JOIN users u ON o.user_id = u.id
    ORDER BY o.id DESC
  `;
  db.query(sql, (err, rows) => {
    if (err) {
      return res.status(500).json({ message: 'ดึงคำสั่งซื้อไม่สำเร็จ', error: err.message });
    }
    res.json(rows);
  });
});

app.get('/api/orders/user/:userId', (req, res) => {
  const userId = Number(req.params.userId);
  if (!userId) {
    return res.status(400).json({ message: 'ไม่พบข้อมูลผู้ใช้' });
  }

  const sql = `
    SELECT id, user_id, shipping_address, total_amount, status, created_at
    FROM orders
    WHERE user_id = ?
    ORDER BY id DESC
  `;
  db.query(sql, [userId], (err, rows) => {
    if (err) {
      return res.status(500).json({ message: 'ดึงประวัติคำสั่งซื้อไม่สำเร็จ', error: err.message });
    }
    res.json(rows);
  });
});

app.get('/api/orders/:id/items', (req, res) => {
  const sql = `
    SELECT oi.*, p.name AS product_name
    FROM order_items oi
    LEFT JOIN products p ON oi.product_id = p.id
    WHERE oi.order_id = ?
  `;
  db.query(sql, [req.params.id], (err, rows) => {
    if (err) {
      return res.status(500).json({ message: 'ดึงรายละเอียดสินค้าในบิลไม่สำเร็จ', error: err.message });
    }
    res.json(rows);
  });
});

app.post('/api/orders', async (req, res) => {
  const { user_id, shipping_address, items } = req.body;
  if (!user_id || !shipping_address || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ message: 'ข้อมูลคำสั่งซื้อไม่ครบถ้วน' });
  }

  const promiseDb = db.promise();
  const conn = await promiseDb.getConnection();

  try {
    await conn.beginTransaction();

    let totalAmount = 0;
    const verifiedItems = [];

    for (const item of items) {
      const qty = Number(item.quantity);
      const [prodRows] = await conn.query(
        'SELECT id, name, price, stock FROM products WHERE id = ? FOR UPDATE',
        [item.product_id]
      );

      if (prodRows.length === 0) {
        throw new Error(`ไม่พบสินค้า ID ${item.product_id}`);
      }
      const prod = prodRows[0];
      if (prod.stock < qty || qty <= 0) {
        throw new Error(`สินค้า "${prod.name}" คงเหลือไม่พอ`);
      }

      totalAmount += Number(prod.price) * qty;
      verifiedItems.push({
        product_id: prod.id,
        quantity: qty,
        price: Number(prod.price)
      });

      await conn.query('UPDATE products SET stock = stock - ? WHERE id = ?', [qty, prod.id]);
    }

    const [orderRes] = await conn.query(
      `INSERT INTO orders (user_id, shipping_address, total_amount, status)
       VALUES (?, ?, ?, 'pending')`,
      [user_id, shipping_address, totalAmount]
    );
    const orderId = orderRes.insertId;

    for (const v of verifiedItems) {
      await conn.query(
        'INSERT INTO order_items (order_id, product_id, quantity, price) VALUES (?, ?, ?, ?)',
        [orderId, v.product_id, v.quantity, v.price]
      );
    }

    await conn.commit();
    res.status(201).json({
      message: 'สร้างคำสั่งซื้อสำเร็จ',
      orderId,
      totalAmount
    });
  } catch (err) {
    await conn.rollback();
    res.status(400).json({ message: err.message || 'สร้างคำสั่งซื้อไม่สำเร็จ' });
  } finally {
    conn.release();
  }
});

app.put('/api/orders/:id/status', requireAdmin, (req, res) => {
  const { status } = req.body;
  if (!status) {
    return res.status(400).json({ message: 'ระบุสถานะคำสั่งซื้อด้วยนะ' });
  }

  db.query('UPDATE orders SET status = ? WHERE id = ?', [status, req.params.id], (err, result) => {
    if (err) {
      return res.status(500).json({ message: 'อัปเดตสถานะไม่สำเร็จ', error: err.message });
    }
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'ไม่พบคำสั่งซื้อนี้' });
    }
    res.json({ message: 'อัปเดตสถานะสำเร็จ' });
  });
});


// 8. สร้าง QR พร้อมเพย์ตามยอดเงินของบิล

app.get('/api/payment-qr', async (req, res) => {
  try {
    const amount = Number(req.query.amount);
    if (!amount || amount <= 0) {
      return res.status(400).json({ message: 'ยอดเงินไม่ถูกต้อง' });
    }

    const promptpayId = process.env.PROMPTPAY_ID || '0812345678';
    const payload = generatePayload(promptpayId, { amount });
    const qrDataUrl = await QRCode.toDataURL(payload, { width: 260, margin: 1 });

    res.json({ amount, promptpayId, qrDataUrl });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'สร้าง QR ไม่สำเร็จ' });
  }
});


// 9. สตาร์ทเซิร์ฟเวอร์ (วางไว้ล่างสุดเสมอ)

app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});