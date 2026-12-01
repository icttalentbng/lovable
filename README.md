# Yalla Cloud Backend (GitHub + Vercel + Supabase)

## 1. สร้างฐานข้อมูลบน Supabase
1. สร้างโปรเจกต์ใหม่บน https://supabase.com
2. ไปที่ **SQL Editor** -> ก๊อปปี้ไฟล์ `supabase_schema.sql` ไปวางแล้วกด **Run**
3. ไปที่ **Project Settings -> API** แล้วจดค่า:
   - `Project URL` (`SUPABASE_URL`)
   - `service_role` secret key (`SUPABASE_SERVICE_ROLE_KEY`)

## 2. Push โค้ดขึ้น GitHub
สร้าง Repository ใหม่บน GitHub แล้วรันคำสั่งในโฟลเดอร์นี้:
```powershell
git remote add origin https://github.com/YOUR_USER/YOUR_REPO.git
git branch -M main
git push -u origin main
```

## 3. Deploy บน Vercel
1. ไปที่ https://vercel.com -> **Add New Project** -> เลือก GitHub Repo ที่เพิ่งสร้าง
2. ในหน้า **Environment Variables** ให้ใส่ค่าเหล่านี้:
   - `SUPABASE_URL` = (จากข้อ 1)
   - `SUPABASE_SERVICE_ROLE_KEY` = (จากข้อ 1)
   - `DASHBOARD_PASSWORD` = รหัสผ่านเข้าหน้า Dashboard (เช่น `admin1234`)
   - `SELFHOST_CLIENT_KEY` = `local-client-key` (หรือตั้งใหม่)
   - `SELFHOST_ADMIN_KEY` = `local-admin-key` (หรือตั้งใหม่)
   - `SESSION_SECRET` = ข้อความสุ่มยาวๆ สำหรับเซ็น Cookie
3. กด **Deploy** -> จะได้ URL เช่น `https://your-app.vercel.app`

## 4. เชื่อม Extension เข้ากับ Vercel
1. เปิด `https://your-app.vercel.app/` -> Login ด้วย `DASHBOARD_PASSWORD`
2. ไปที่ Tab **3. Export Config & Icons** -> กด **Download `custom_config.json`** สำหรับ `user_extension` และ `admin_extension`
3. นำไฟล์ไปวางทับในโฟลเดอร์ `user_extension/` และ `admin_extension/` แล้วกด **Reload** ใน `chrome://extensions`
