// Pengaturan koneksi BeroPrint.
// URL dan "anon/publishable key" Supabase AMAN ditaruh di sini: keduanya memang
// untuk dipakai di browser. Data pribadi dilindungi oleh aturan akses (RLS) di
// supabase/schema.sql, bukan oleh kerahasiaan kunci ini.
// JANGAN PERNAH menaruh "service_role key" atau password di file ini.
window.BP_CONFIG = {
  supabaseUrl: 'https://tjqxsjfjrbbqjqqdwiqw.supabase.co',
  supabaseAnonKey: 'sb_publishable_1WtNcB-LQawaR1daxtlL_A_WgaHJwxG', // publishable key (aman untuk browser)
  shopName: 'BeroPrint',
  waNumber: '6285156675858', // nomor WA untuk tombol tanya/pesan (format 62…)
  tagline: 'Percetakan & kebutuhan usaha Anda'
};
