"use strict";

/* Kur'an Çalışma Aracı — sunucusuz sürüm.
 *
 * Veri hazır JSON dosyalarından okunur (pwa_hazirla.py üretir).
 * Kelime bölmesi ve doğrulama geçişinin üç özelliği tarayıcıda YENİDEN
 * HESAPLANMAZ; 6236 ayette doğrulanmış Python kodunun çıktısı kullanılır.
 * Kullanıcının çevirileri ve hata kayıtları IndexedDB'de, cihazda kalır.
 */

const el = (id) => document.getElementById(id);

const MEAL_ADLARI = ["Diyanet İşleri", "Diyanet Vakfı", "Elmalılı Yazır", "Y. N. Öztürk"];
const KATEGORI_ADI = {
  kok_bilmiyorum: "Kelimeyi hiç bilmiyordum",
  turkce_karistirma: "Türkçedeki karşılığıyla karıştırdım",
  anlam_tutmadi: "Kelimeyi biliyordum ama burada başka anlamda",
  kalip_valans: "Kalıp ya da edat anlamı değiştirdi",
  irab: "Kim yapıyor / kime söyleniyor karıştı",
  baglam: "Cümleyi yanlış kurdum",
  meal_farki: "Hata değil, mealler farklı söylemiş",
};
let durum = {
  sure: 1,
  ayet: 1,
  sureVerisi: null,
  ayetVerisi: null,
  dizin: null,
  ceviri: null,
  hatalar: [],
  secilenKelime: null,
  mealAcik: false,
  kontrolEdildi: false,
  uyariSiralari: new Map(),
};

// --- IndexedDB ------------------------------------------------------------

const VT_ADI = "kuran-calisma";
let vt = null;

function vtAc() {
  return new Promise((coz, red) => {
    const istek = indexedDB.open(VT_ADI, 2);
    istek.onupgradeneeded = () => {
      const d = istek.result;
      if (!d.objectStoreNames.contains("ceviri")) {
        const s = d.createObjectStore("ceviri", { keyPath: "id", autoIncrement: true });
        s.createIndex("ayet", ["sure", "ayet"]);
      }
      if (!d.objectStoreNames.contains("hata")) {
        const s = d.createObjectStore("hata", { keyPath: "id", autoIncrement: true });
        s.createIndex("ayet", ["sure", "ayet"]);
      }
      if (!d.objectStoreNames.contains("kart_gecmisi")) {
        const s = d.createObjectStore("kart_gecmisi", { keyPath: "id", autoIncrement: true });
        s.createIndex("hata_id", "hata_id");
      }
    };
    istek.onsuccess = () => coz(istek.result);
    istek.onerror = () => red(new Error("Veri deposu açılamadı: " + istek.error));
  });
}

function islem(depo, mod) {
  return vt.transaction(depo, mod).objectStore(depo);
}

function beklet(istek) {
  return new Promise((coz, red) => {
    istek.onsuccess = () => coz(istek.result);
    istek.onerror = () => red(istek.error);
  });
}

const kayit = {
  ekle: (depo, nesne) => beklet(islem(depo, "readwrite").add(nesne)),
  hepsi: (depo) => beklet(islem(depo, "readonly").getAll()),
  ayetinkiler: (depo, sure, ayet) =>
    beklet(islem(depo, "readonly").index("ayet").getAll([sure, ayet])),
  temizle: (depo) => beklet(islem(depo, "readwrite").clear()),
  guncelle: (depo, nesne) => beklet(islem(depo, "readwrite").put(nesne)),
};

// --- veri ----------------------------------------------------------------

const sureOnbellek = new Map();

async function sureYukle(no) {
  if (sureOnbellek.has(no)) return sureOnbellek.get(no);
  const cevap = await fetch(`veri/sure-${no}.json`);
  if (!cevap.ok) throw new Error(`Sure ${no} verisi bulunamadı.`);
  const veri = await cevap.json();
  sureOnbellek.set(no, veri);
  return veri;
}

async function dizinYukle() {
  if (durum.dizin) return durum.dizin;
  const cevap = await fetch("veri/dizin.json");
  if (!cevap.ok) throw new Error("Sure listesi bulunamadı.");
  durum.dizin = await cevap.json();
  return durum.dizin;
}

function sureBilgisi(no) {
  return (durum.dizin || []).find((s) => s.no === no);
}

// Kart ekranlarında ayetin nereden geldiğini yazar: "Bakara 2:255".
function kartKonumYazisi(sure, ayet) {
  const s = sureBilgisi(sure);
  return `${s ? s.ad_tr + " " : ""}${sure}:${ayet}`;
}

function simdi() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
    + `T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// --- gezinme bildirimi ----------------------------------------------------

function gezinmeHatasi(mesaj) {
  const alan = el("gezinme-hata");
  alan.textContent = mesaj;
  alan.hidden = !mesaj;
  alan.classList.remove("bekliyor");
}

let bekleyenZamanlayici = null;

function bekleniyorGoster(mesaj) {
  bekleniyorTemizle();
  bekleyenZamanlayici = setTimeout(() => {
    const alan = el("gezinme-hata");
    alan.textContent = mesaj;
    alan.classList.add("bekliyor");
    alan.hidden = false;
  }, 400);
}

function bekleniyorTemizle() {
  if (bekleyenZamanlayici) {
    clearTimeout(bekleyenZamanlayici);
    bekleyenZamanlayici = null;
  }
}

function durumYaz(alan, mesaj, sure = 2500) {
  alan.textContent = mesaj;
  if (mesaj && sure) setTimeout(() => {
    if (alan.textContent === mesaj) alan.textContent = "";
  }, sure);
}

// --- çizim ----------------------------------------------------------------

function kelimeMetni(sira) {
  return durum.ayetVerisi.p
    .filter((p) => p[0] === 1 && p[2] === sira)
    .map((p) => p[1]).join(" ");
}

function ayetCiz() {
  const v = durum.ayetVerisi;
  const s = sureBilgisi(durum.sure);

  const konum = el("konum");
  konum.textContent = s.ad_tr + " (";
  const ad = document.createElement("bdi");
  ad.dir = "rtl"; ad.lang = "ar";
  ad.textContent = s.ad_ar;
  konum.appendChild(ad);
  konum.appendChild(document.createTextNode(
    `) — ${durum.sure}:${durum.ayet} / ${s.ayet_sayisi} ayet`));

  el("atla-sure").value = durum.sure;
  el("atla-ayet").value = durum.ayet;

  const besmele = el("besmele");
  besmele.textContent = v.b || "";
  besmele.hidden = !v.b;

  const isaretli = new Set(
    durum.hatalar.filter((h) => h.kelime_sira != null).map((h) => h.kelime_sira));

  const arapca = el("arapca");
  arapca.textContent = "";
  const parca = document.createDocumentFragment();
  v.p.forEach((p) => {
    if (p[0] === 0) {
      const m = document.createElement("span");
      m.className = "isaret";
      m.textContent = p[1];
      parca.appendChild(m);
    } else {
      const x = document.createElement("span");
      x.className = "kelime"
        + (isaretli.has(p[2]) ? " isaretli" : "")
        + (durum.uyariSiralari.has(p[2]) ? " uyari" : "");
      x.textContent = p[1];
      x.dataset.sira = p[2];
      x.title = `${durum.sure}:${durum.ayet}:${p[2]}`;
      x.addEventListener("click", () => kelimeSec(p[2]));
      parca.appendChild(x);
    }
    parca.appendChild(document.createTextNode(" "));
  });
  arapca.appendChild(parca);

  el("onceki").disabled = !oncekiAyet();
  el("sonraki").disabled = !sonrakiAyet();

  el("ceviri-metin").value = durum.ceviri ? durum.ceviri.metin : "";
  el("ceviri-durum").textContent =
    durum.ceviri ? `kayıtlı — ${durum.ceviri.tarih}` : "";

  // MEAL KİLİDİ + DOĞRULAMA GEÇİŞİ
  durum.mealAcik = false;
  durum.kontrolEdildi = false;
  el("mealler").hidden = true;
  el("mealler").textContent = "";
  el("meal-goster").disabled = true;
  el("meal-kilit").hidden = !!durum.ceviri;
  el("dogrulama-bolum").hidden = true;
  el("dogrulama-liste").textContent = "";
  el("kontrol-ettim").hidden = false;

  if (durum.ceviri) uyariCiz();

  hataFormuKapat();
  hatalariCiz();
}

function hatalariCiz() {
  const bolum = el("kayitli-hatalar");
  const liste = el("hata-liste");
  liste.textContent = "";
  if (!durum.hatalar.length) { bolum.hidden = true; return; }
  bolum.hidden = false;
  durum.hatalar.forEach((h) => {
    const li = document.createElement("li");
    if (h.kelime) {
      const k = document.createElement("bdi");
      k.dir = "rtl"; k.lang = "ar";
      k.textContent = h.kelime;
      li.appendChild(k);
      li.appendChild(document.createTextNode(` (${h.kelime_sira}) — `));
    }
    const kat = document.createElement("span");
    kat.className = "kategori";
    kat.textContent = KATEGORI_ADI[h.kategori] || h.kategori;
    li.appendChild(kat);
    if (h.dogru_hali) li.appendChild(document.createTextNode(` — doğrusu: ${h.dogru_hali}`));
    if (h.aciklama) li.appendChild(document.createTextNode(` — ${h.aciklama}`));
    const t = document.createElement("span");
    t.className = "tarih";
    t.textContent = ` · ${h.tarih}`;
    li.appendChild(t);
    liste.appendChild(li);
  });
}

// "6:9" "13:16" -> "6:9 ve 13:16"; çok fazlaysa ilk üçü + kalan sayısı.
function ayetListesiYaz(anahtarlar) {
  const sirali = anahtarlar
    .map((a) => a.split(":").map(Number))
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .map(([s, a]) => `${s}:${a}`);
  const gosterilen = sirali.slice(0, 3);
  let yazi = gosterilen.length === 1
    ? gosterilen[0]
    : gosterilen.slice(0, -1).join(", ") + " ve " + gosterilen[gosterilen.length - 1];
  if (sirali.length > 3) yazi += ` (+${sirali.length - 3})`;
  return yazi;
}

// Bu ayetteki hangi kelimelerin KÖKÜ, geçmiş hata kayıtlarında başka
// ayetlerde de geçiyor — "daha önce burada zorlanmıştın" uyarısı.
// Doğru anlamı söylemez, yalnızca nerede yanıldığını hatırlatır.
async function uyariKelimeleriBul() {
  const v = durum.ayetVerisi;
  const siralar = Array.from(new Set(v.p.filter((p) => p[0] === 1).map((p) => p[2])));
  const kokAyetler = await kokAyetSayaci();
  const buradaki = `${durum.sure}:${durum.ayet}`;

  const adaylar = [];
  for (const sira of siralar) {
    const anahtarlar = await kelimeTekrarAnahtarlari(durum.sure, durum.ayet, sira);
    // Kelime birden çok gruba birden girebilir (REM·ACC gibi); en güçlü
    // sinyali (en çok tekrar edeni) veren anahtarı kullan.
    let enIyi = null;
    for (const anahtar of anahtarlar) {
      const ayetSeti = kokAyetler.get(anahtar);
      if (!ayetSeti) continue;
      const digerleri = Array.from(ayetSeti).filter((a) => a !== buradaki);
      if (!digerleri.length) continue;
      if (!enIyi || digerleri.length > enIyi.kokTekrar) {
        enIyi = {
          sira, kelime: kelimeMetni(sira),
          kokTekrar: digerleri.length,
          digerleriYazi: ayetListesiYaz(digerleri),
        };
      }
    }
    if (enIyi) adaylar.push(enIyi);
  }
  adaylar.sort((a, b) => b.kokTekrar - a.kokTekrar);
  return adaylar.slice(0, 3);
}

async function uyariCiz() {
  const adaylar = await uyariKelimeleriBul();
  durum.uyariSiralari = new Map(adaylar.map((a) => [a.sira, a]));

  document.querySelectorAll(".kelime").forEach((s) => {
    const sira = Number(s.dataset.sira);
    const aday = durum.uyariSiralari.get(sira);
    s.classList.toggle("uyari", !!aday);
    const temel = `${durum.sure}:${durum.ayet}:${sira}`;
    s.title = aday ? `${temel} — ${aday.kelime}: ${aday.digerleriYazi}'de yanlış çevirmiştin` : temel;
  });

  const liste = el("dogrulama-liste");
  liste.textContent = "";
  if (!adaylar.length) {
    const li = document.createElement("li");
    li.className = "yok";
    li.textContent = "Bu ayette daha önce zorlandığın bir kök yok.";
    liste.appendChild(li);
  } else {
    adaylar.forEach((a) => {
      const li = document.createElement("li");
      const k = document.createElement("bdi");
      k.className = "kelimeler";
      k.dir = "rtl"; k.lang = "ar";
      k.textContent = a.kelime;
      li.appendChild(k);
      li.appendChild(document.createTextNode(` — ${a.digerleriYazi}'de yanlış çevirmiştin`));
      liste.appendChild(li);
    });
  }
  el("dogrulama-bolum").hidden = false;
}

// Bazı mealler birkaç ayeti tek blokta veriyor; aynı metin arka
// arkaya tekrar eder (ör. 15:58-59-60). O bloktaki ilk/son ayet
// numaralarını döndürür, tek ayetse null.
function mealBlokAraligi(meal_indeksi) {
  const ayetler = durum.sureVerisi.ayetler;
  const suraki = ayetler.findIndex((a) => a.a === durum.ayet);
  const metin = durum.ayetVerisi.m[meal_indeksi];
  if (!metin) return null;
  let ilk = suraki;
  let son = suraki;
  while (ilk > 0 && ayetler[ilk - 1].m[meal_indeksi] === metin) ilk--;
  while (son < ayetler.length - 1 && ayetler[son + 1].m[meal_indeksi] === metin) son++;
  return ilk === son ? null : { ilk: ayetler[ilk].a, son: ayetler[son].a };
}

function mealleriCiz() {
  const kap = el("mealler");
  kap.textContent = "";
  durum.ayetVerisi.m.forEach((metin, i) => {
    const d = document.createElement("div");
    d.className = "meal";
    const h = document.createElement("h3");
    h.textContent = MEAL_ADLARI[i];
    const p = document.createElement("p");
    p.textContent = metin;
    d.appendChild(h); d.appendChild(p);
    const aralik = mealBlokAraligi(i);
    if (aralik) {
      const not = document.createElement("p");
      not.className = "ipucu";
      not.textContent = `Bu meal ${aralik.ilk}-${aralik.son}'i birlikte veriyor.`;
      d.appendChild(not);
    }
    kap.appendChild(d);
  });
  kap.hidden = false;
}

// --- eylemler -------------------------------------------------------------

function oncekiAyet() {
  if (durum.ayet > 1) return { sure: durum.sure, ayet: durum.ayet - 1 };
  if (durum.sure > 1) {
    const s = sureBilgisi(durum.sure - 1);
    return { sure: durum.sure - 1, ayet: s.ayet_sayisi };
  }
  return null;
}

function sonrakiAyet() {
  const s = sureBilgisi(durum.sure);
  if (durum.ayet < s.ayet_sayisi) return { sure: durum.sure, ayet: durum.ayet + 1 };
  if (durum.sure < 114) return { sure: durum.sure + 1, ayet: 1 };
  return null;
}

async function ayetYukle(sure, ayet) {
  try {
    const s = sureBilgisi(sure);
    if (!s) throw new Error(`Sure bulunamadı: ${sure}`);
    if (ayet < 1 || ayet > s.ayet_sayisi) {
      throw new Error(`Ayet bulunamadı: ${sure}:${ayet}`);
    }
    const veri = await sureYukle(sure);
    const a = veri.ayetler.find((x) => x.a === ayet);
    if (!a) throw new Error(`Ayet bulunamadı: ${sure}:${ayet}`);

    const ceviriler = await kayit.ayetinkiler("ceviri", sure, ayet);
    durum.sure = sure;
    durum.ayet = ayet;
    durum.sureVerisi = veri;
    durum.ayetVerisi = a;
    durum.ceviri = ceviriler.length ? ceviriler[ceviriler.length - 1] : null;
    durum.hatalar = await kayit.ayetinkiler("hata", sure, ayet);
    durum.uyariSiralari = new Map();

    bekleniyorTemizle();
    gezinmeHatasi("");
    ayetCiz();
    // Odak çeviri kutusunda olsun: "Sonraki" gibi bir düğmedeyken
    // yazmaya başlayınca boşluk tuşu o düğmeyi tetikleyip sayfayı
    // değiştirebiliyordu. Her ayet yüklemesinde (açılış + gezinme)
    // odağı buraya alıyoruz.
    el("ceviri-metin").focus({ preventScroll: true });
    window.scrollTo(0, 0);
    try { localStorage.setItem("son-ayet", `${sure}:${ayet}`); } catch (e) { /* yok say */ }
  } catch (e) {
    bekleniyorTemizle();
    gezinmeHatasi(e.message);
  }
}

async function kelimeSec(sira) {
  const metin = kelimeMetni(sira);
  durum.secilenKelime = { sira, metin };
  document.querySelectorAll(".kelime.secili")
    .forEach((s) => s.classList.remove("secili"));
  document.querySelectorAll(`.kelime[data-sira="${sira}"]`)
    .forEach((s) => s.classList.add("secili"));
  el("hata-kelime").textContent = metin;
  el("hata-dogru-hali").value = "";
  el("hata-not").value = "";
  el("hata-bolum").hidden = false;
  el("hata-bolum").scrollIntoView({ block: "nearest" });

  // Kelime meali de mealler gibi kendi çevirini kaydetmeden görünmez —
  // aynı pedagojik kural: önce kendi çabanı harca.
  const kmEl = el("hata-kelime-meali");
  const meal = durum.ceviri ? await kelimeMeali(durum.sure, durum.ayet, sira) : null;
  kmEl.textContent = meal ? `Kelime meali: ${meal}` : "";
  kmEl.hidden = !meal;
}

function hataFormuKapat() {
  durum.secilenKelime = null;
  el("hata-bolum").hidden = true;
  document.querySelectorAll(".kelime.secili")
    .forEach((s) => s.classList.remove("secili"));
}

async function ceviriKaydet() {
  const metin = el("ceviri-metin").value.trim();
  if (!metin) return durumYaz(el("ceviri-durum"), "Önce çevirini yaz.");
  try {
    const nesne = {
      sure: durum.sure, ayet: durum.ayet, metin, tarih: simdi(),
    };
    // Aynı ayete tekrar yazınca YENİ kayıt değil, ÜZERİNE YAZILIR —
    // eskiden her kaydetme ayrı bir satır bırakıyordu, aynı ayete
    // dönüp küçük bir düzeltme yapmak bile kaydı çoğaltıyordu.
    if (durum.ceviri && durum.ceviri.id != null) {
      nesne.id = durum.ceviri.id;
      await kayit.guncelle("ceviri", nesne);
    } else {
      nesne.id = await kayit.ekle("ceviri", nesne);
    }
    durum.ceviri = nesne;
    durumYaz(el("ceviri-durum"), "kaydedildi", 0);
    el("meal-kilit").hidden = true;
    durum.kontrolEdildi = false;
    el("meal-goster").disabled = true;
    await uyariCiz();
  } catch (e) {
    durumYaz(el("ceviri-durum"), "Kaydedilemedi: " + e.message, 4000);
  }
}

function kontrolEttim() {
  durum.kontrolEdildi = true;
  el("meal-goster").disabled = false;
  mealleriGoster();
}

function mealleriGoster() {
  if (durum.mealAcik) return;
  if (!durum.ceviri) {
    return durumYaz(el("ceviri-durum"), "Önce kendi çevirini kaydet.");
  }
  if (!durum.kontrolEdildi) {
    return durumYaz(el("ceviri-durum"), "Önce \u201CKontrol ettim, mealleri aç\u201D düğmesine bas.");
  }
  mealleriCiz();
  durum.mealAcik = true;
  el("meal-goster").disabled = true;
}

async function hataKaydet(olay) {
  olay.preventDefault();
  const k = durum.secilenKelime;
  const kategori = document.querySelector("input[name=kategori]:checked").value;
  try {
    const nesne = {
      sure: durum.sure,
      ayet: durum.ayet,
      kelime_sira: k ? k.sira : null,
      kelime: k ? k.metin : null,
      kategori,
      dogru_hali: el("hata-dogru-hali").value.trim() || null,
      aciklama: el("hata-not").value.trim() || null,
      tarih: simdi(),
    };
    nesne.id = await kayit.ekle("hata", nesne);
    durum.hatalar.push(nesne);
    durumYaz(el("hata-durum"), "kaydedildi");
    hataFormuKapat();
    hatalariCiz();
    document.querySelectorAll(`.kelime[data-sira="${nesne.kelime_sira}"]`)
      .forEach((s) => s.classList.add("isaretli"));
  } catch (e) {
    durumYaz(el("hata-durum"), "Kaydedilemedi: " + e.message, 4000);
  }
}

// --- dışa / içe aktarma ---------------------------------------------------

function dosyaIndir(ad, icerik, tur) {
  const bag = URL.createObjectURL(new Blob([icerik], { type: tur }));
  const a = document.createElement("a");
  a.href = bag;
  a.download = ad;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(bag), 1000);
}

function bilgiGoster(baslik, metin, onay) {
  const kutu = el("bilgi-kutusu");
  el("bilgi-baslik").textContent = baslik;
  el("bilgi-metin").textContent = metin;
  el("bilgi-vazgec").hidden = !onay;
  kutu.returnValue = "";
  return new Promise((coz) => {
    const tamam = () => { kutu.close("tamam"); coz(true); };
    const vazgec = () => { kutu.close("vazgec"); coz(false); };
    el("bilgi-tamam").onclick = tamam;
    el("bilgi-vazgec").onclick = vazgec;
    kutu.showModal();
  });
}

// Dışa aktarılan dosya çoğunlukla bir yapay zekaya yükleyip analiz
// ettirmek için kullanılıyor — çeviri/hata kaydı tek başına "ne
// yanlış gitti"yi göstermiyor, ayetin kaç kelime olduğu ve hataya
// bağlı kelimenin kökü/lemma/babı da lazım. Bu bağlamı IndexedDB'ye
// KALICI OLARAK yazmıyoruz (hesaplanmış veri, tekrar üretilebilir);
// yalnızca dışa aktarırken veri dosyalarından anlık ekliyoruz.
async function ayetinKelimeSayisi(sure, ayet) {
  const veri = await sureYukle(sure);
  const a = veri.ayetler.find((x) => x.a === ayet);
  return a ? new Set(a.p.filter((p) => p[0] === 1).map((p) => p[2])).size : null;
}

// Ayet başına hata yanıltıcı — ayet uzunluğu 1 kelimeden 128'e kadar
// değişiyor. 100 kelimede hata, uzunluktan bağımsız karşılaştırılabilir.
// kuran-calisma.md özeti ve Skor kutusu aynı sayıyı göstersin diye tek
// yerde. Hata kaydı çevirisi olmayan bir ayete de düşülebiliyor; o
// ayetin kelimeleri paydada yok, bu yüzden kaydı da sayılmaz.
async function hataSikligi(ceviriler, hatalar) {
  const ayetler = new Set(ceviriler.map((c) => `${c.sure}:${c.ayet}`));
  let kelime = 0;
  for (const anahtar of ayetler) {
    const [sure, ayet] = anahtar.split(":").map(Number);
    kelime += await ayetinKelimeSayisi(sure, ayet);
  }
  const hata = hatalar.filter((h) =>
    h.kategori !== "meal_farki" && ayetler.has(`${h.sure}:${h.ayet}`)).length;
  return { kelime, hata, yuzKelimede: kelime ? (100 * hata) / kelime : 0 };
}

async function kelimeMorfolojisi(sure, ayet, sira) {
  if (sira == null) return {};
  const veri = await sureYukle(sure);
  const a = veri.ayetler.find((x) => x.a === ayet);
  const m = a && (a.k || [])[sira - 1];
  if (!m) return {};
  const [kok, lemma, vf, yapi] = m;
  return { kok: kok || null, lemma: lemma || null, vf: vf || null, yapi: yapi || null };
}

// Bir kelimenin TEKRAR TAKİBİ için kullanılacak anahtar(lar)ı. Kökü
// varsa tek anahtar odur (eskisi gibi). Kökü yoksa (edat/zamir/bağlaç)
// ve morfolojide dar/belirgin bir yapısal grup etiketlenmişse (bkz.
// pwa_hazirla.py YAPISAL_GRUP_HARIC) o grup(lar) anahtar olur — bir
// kelime birden çok gruba BİRDEN ait olabilir (ör. فَإِنَّكَ hem "REM"
// hem "ACC"), o yüzden tek bir birleşik anahtar değil, bir DİZİ döner.
// Hiçbiri yoksa (PRON/P/CONJ/DET/REL gibi çok yaygın yapılar) boş dizi
// döner: bu kelime hiçbir tekrar sinyaline katılmaz — kasıtlı, bkz.
// pwa_hazirla.py'deki gerekçe.
async function kelimeTekrarAnahtarlari(sure, ayet, sira) {
  const { kok, yapi } = await kelimeMorfolojisi(sure, ayet, sira);
  if (kok) return [kok];
  if (yapi) return yapi.split("·");
  return [];
}

// Türkçe kelime kelime meali. Kaynak bazen birden çok Arapça kelimeyi
// tek çeviri biriminde birleştirdiği için her sira'da karşılık olmayabilir
// (null) — o zaman kelimenin anlamı önceki sıradaki metne gömülüdür.
async function kelimeMeali(sure, ayet, sira) {
  if (sira == null) return null;
  const veri = await sureYukle(sure);
  const a = veri.ayetler.find((x) => x.a === ayet);
  return (a && (a.km || [])[sira - 1]) || null;
}

// kuran-calisma.md, export.py'nin (sunucu sürümü) ürettiğiyle aynı biçimi
// tarayıcıda üretir: her ayette Arapça + kendi çevirin + dört meal +
// varsa hata kayıtların yan yana. Bir sohbete yükleyip SATIR SATIR
// karşılaştırma için bu format kuran-calisma.json'dan daha okunaklı;
// sayısal analiz (kategori dağılımı, zamanla değişim) için JSON kalsın.
async function calismaMDUret(ceviriler, hatalar) {
  if (!ceviriler.length) return null;
  const satirlar = [];
  const yaz = (s) => satirlar.push(s);

  const ayetAnahtari = new Map();
  ceviriler.forEach((c) => ayetAnahtari.set(`${c.sure}:${c.ayet}`, { sure: c.sure, ayet: c.ayet }));
  const ayetler = Array.from(ayetAnahtari.values())
    .sort((a, b) => a.sure - b.sure || a.ayet - b.ayet);

  yaz("# Kur'an çalışma kaydı\n");
  yaz("Bu dosya, kendi çevirilerimi ve anlamadığım yerlere düştüğüm");
  yaz("notları içeriyor. Mealler karşılaştırma için birlikte veriliyor.\n");
  const gercekHatalar = hatalar.filter((h) => h.kategori !== "meal_farki");
  const mealFarkiSayisi = hatalar.length - gercekHatalar.length;

  const siklik = await hataSikligi(ceviriler, hatalar);

  yaz("## Özet\n");
  yaz(`- Çeviri kaydı: **${ceviriler.length}** (${ayetler.length} farklı ayet, ${siklik.kelime} kelime)`);
  yaz(`- Hata kaydı: **${gercekHatalar.length}**`
    + (mealFarkiSayisi ? ` (+ ${mealFarkiSayisi} meal farkı notu — hata sayılmaz, ayrı)` : ""));
  yaz(`- 100 kelimede hata: **${siklik.yuzKelimede.toFixed(1)}**`);
  const tarihler = ceviriler.map((c) => c.tarih).sort();
  yaz(`- Tarih aralığı: ${tarihler[0].slice(0, 10)} — ${tarihler[tarihler.length - 1].slice(0, 10)}`);

  const sureSayilari = new Map();
  ayetler.forEach((a) => sureSayilari.set(a.sure, (sureSayilari.get(a.sure) || 0) + 1));
  const sureListesi = Array.from(sureSayilari.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([no, n]) => `${sureBilgisi(no).ad_tr} (${n} ayet)`)
    .join(", ");
  yaz(`- Çalışılan sureler: ${sureListesi}`);

  yaz("\n## Hata kategorilerinin dağılımı\n");
  if (gercekHatalar.length) {
    const dagitim = new Map();
    gercekHatalar.forEach((h) => dagitim.set(h.kategori, (dagitim.get(h.kategori) || 0) + 1));
    yaz("| Kategori | Adet | Oran |");
    yaz("|---|---:|---:|");
    Array.from(dagitim.entries()).sort((a, b) => b[1] - a[1]).forEach(([kat, n]) => {
      yaz(`| ${KATEGORI_ADI[kat] || kat} | ${n} | %${Math.round(100 * n / gercekHatalar.length)} |`);
    });
  } else {
    yaz("_Hata kaydı yok._");
  }

  // Kelimenin YÜZEY biçimine değil KÖKÜNE (köksüzse yapısal grubuna —
  // bkz. kelimeTekrarAnahtarlari) bakılır (جَعَلَ / جَعَلْنَـٰهُ / جَعَلُوا۟
  // aynı köktür, فَإِنَّكَ / وَإِنَّ aynı ailedendir); aynı ayetteki birden
  // çok kayıt tek olay sayılır; TÜM geçmişe bakılır (yalnızca bu dışa
  // aktarıma değil) — kokAyetSayaci() zaten bunların hepsini doğru
  // yapıyor (Adım 1/3).
  const kokAyetler = await kokAyetSayaci();
  const kokOrnekleri = new Map();
  for (const h of gercekHatalar) {
    if (h.kelime_sira == null || !h.kelime) continue;
    const anahtarlar = await kelimeTekrarAnahtarlari(h.sure, h.ayet, h.kelime_sira);
    for (const anahtar of anahtarlar) {
      if (!kokOrnekleri.has(anahtar)) kokOrnekleri.set(anahtar, new Set());
      kokOrnekleri.get(anahtar).add(h.kelime);
    }
  }
  const cokTekrarlanan = Array.from(kokAyetler.entries())
    .filter(([, ayetSeti]) => ayetSeti.size > 1)
    .sort((a, b) => b[1].size - a[1].size);
  if (cokTekrarlanan.length) {
    yaz("\n## Birden çok ayette tekrar eden kökler / kalıplar\n");
    cokTekrarlanan.forEach(([kok, ayetSeti]) => {
      const ornekler = kokOrnekleri.has(kok) ? Array.from(kokOrnekleri.get(kok)).join(" / ") : kok;
      yaz(`- ${ornekler} — ${ayetSeti.size} farklı ayette`);
    });
  }

  yaz("\n---\n");
  yaz("## Ayet ayet kayıtlar\n");

  for (const { sure, ayet } of ayetler) {
    const s = sureBilgisi(sure);
    const veri = await sureYukle(sure);
    const a = veri.ayetler.find((x) => x.a === ayet);
    if (!a) continue;

    yaz(`\n### ${s.ad_tr} ${sure}:${ayet}\n`);
    if (a.b) {
      yaz(`_(sure başı besmelesi: ${a.b} — ayetin kendi kelimelerine dahil değil)_\n`);
    }
    yaz(`**Arapça:** ${a.p.map((p) => p[1]).join(" ")}\n`);

    ceviriler.filter((c) => c.sure === sure && c.ayet === ayet).forEach((c) => {
      yaz(`**Kendi çevirim** (${c.tarih.slice(0, 10)}):`);
      yaz("> " + c.metin.replace(/\n/g, "\n> ") + "\n");
    });

    yaz("**Mealler:**\n");
    a.m.forEach((metin, i) => { if (metin) yaz(`- _${MEAL_ADLARI[i]}:_ ${metin}`); });

    const ayetHatalari = hatalar.filter((h) => h.sure === sure && h.ayet === ayet);
    if (ayetHatalari.length) {
      yaz("\n**Takıldığım yerler:**\n");
      ayetHatalari.forEach((h) => {
        let parca = "- ";
        if (h.kelime) parca += `${h.kelime} (kelime ${h.kelime_sira}) — `;
        parca += `**${KATEGORI_ADI[h.kategori] || h.kategori}**`;
        if (h.dogru_hali) parca += ` — doğrusu: ${h.dogru_hali}`;
        if (h.aciklama) parca += ` — ${h.aciklama}`;
        yaz(parca);
      });
    }
  }

  return satirlar.join("\n") + "\n";
}

async function disaAktar() {
  const ceviriler = await kayit.hepsi("ceviri");
  const hatalar = await kayit.hepsi("hata");

  const ceviriZengin = [];
  for (const c of ceviriler) {
    ceviriZengin.push({ ...c, kelime_sayisi: await ayetinKelimeSayisi(c.sure, c.ayet) });
  }
  const hataZengin = [];
  for (const h of hatalar) {
    hataZengin.push({
      ...h,
      kelime_sayisi: await ayetinKelimeSayisi(h.sure, h.ayet),
      ...(await kelimeMorfolojisi(h.sure, h.ayet, h.kelime_sira)),
    });
  }

  const paket = {
    bicim: "kuran-calisma",
    surum: 2,
    tarih: simdi(),
    ceviri: ceviriZengin,
    hata: hataZengin,
  };
  const md = await calismaMDUret(ceviriler, hatalar);

  dosyaIndir("kuran-calisma.json", JSON.stringify(paket, null, 1), "application/json");
  if (md) dosyaIndir("kuran-calisma.md", md, "text/markdown");

  await bilgiGoster("Dışa aktarıldı",
    md
      ? `${paket.ceviri.length} çeviri, ${paket.hata.length} hata kaydı iki dosyaya yazıldı: `
        + `"kuran-calisma.json" (sayısal analiz için) ve "kuran-calisma.md" (okuyup karşılaştırmak için).`
      : `${paket.ceviri.length} çeviri, ${paket.hata.length} hata kaydı `
        + `"kuran-calisma.json" dosyasına yazıldı.`);
}

async function iceAktarDosya(dosya) {
  let ham;
  try {
    ham = await dosya.text();
  } catch (e) {
    return bilgiGoster("Okunamadı", "Dosya açılamadı: " + e.message);
  }
  // Bazı editörler dosyanın başına BOM ekliyor.
  const temiz = ham.replace(/^﻿/, "").trim();
  if (!temiz) {
    return bilgiGoster("Boş", "Seçilen dosya boş görünüyor.");
  }
  return iceAktarIsle(temiz);
}

async function iceAktarIsle(temiz) {
  let paket;
  try {
    paket = JSON.parse(temiz);
  } catch (e) {
    return bilgiGoster("Okunamadı", `İçerik geçerli JSON değil: ${e.message}`);
  }
  if (!paket || paket.bicim !== "kuran-calisma"
      || !Array.isArray(paket.ceviri) || !Array.isArray(paket.hata)) {
    return bilgiGoster("Tanınmadı",
      "Bu dosya bu programın dışa aktardığı bir yedek değil.");
  }
  const mevcut = (await kayit.hepsi("ceviri")).length
    + (await kayit.hepsi("hata")).length;
  const onay = await bilgiGoster("İçe aktarılsın mı?",
    `Dosyada ${paket.ceviri.length} çeviri, ${paket.hata.length} hata kaydı var. `
    + `Cihazdaki ${mevcut} kayıt SİLİNİP bunlarla değiştirilecek.`, true);
  if (!onay) return;

  // Yalnızca gerçekten saklanan alanları al — dışa aktarımda eklenen
  // hesaplanmış bağlam (kelime_sayisi, kok, lemma, vf) tekrar
  // veritabanına yazılmasın, dosya elle düzenlenmişse de zararsız
  // kalsın.
  const CEVIRI_ALANLARI = ["sure", "ayet", "metin", "tarih"];
  const HATA_ALANLARI = [
    "sure", "ayet", "kelime_sira", "kelime", "kategori",
    "dogru_hali", "aciklama", "tarih", "kart_disi",
  ];
  const sec = (nesne, alanlar) => {
    const cikti = {};
    for (const a of alanlar) if (nesne[a] !== undefined) cikti[a] = nesne[a];
    return cikti;
  };

  await kayit.temizle("ceviri");
  await kayit.temizle("hata");
  for (const c of paket.ceviri) {
    await kayit.ekle("ceviri", sec(c, CEVIRI_ALANLARI));
  }
  for (const h of paket.hata) {
    await kayit.ekle("hata", sec(h, HATA_ALANLARI));
  }
  await bilgiGoster("İçe aktarıldı",
    `${paket.ceviri.length} çeviri, ${paket.hata.length} hata kaydı yüklendi.`);
  await ayetYukle(durum.sure, durum.ayet);
}

// --- sekmeler: üç ekran arasında geçiş -------------------------------------
//
// Çeviri Çalışma / Hatalı Kelime Kartları / Rastgele Kelime Kartları.
// Önceki/Git/Sonraki yalnızca Çeviri Çalışma sekmesindeyken görünür —
// aksi hâlde arka planda görünmeden ayeti değiştirebiliyordu.

let aktifSekme = "calisma";

async function sekmeGoster(sekme) {
  if (sekme === aktifSekme) return;
  const onceki = aktifSekme;
  aktifSekme = sekme;

  el("calisma-ekrani").hidden = sekme !== "calisma";
  el("kart-ekrani").hidden = sekme !== "kart";
  el("nadir-ekrani").hidden = sekme !== "nadir";
  el("ayet-gezinme").hidden = sekme !== "calisma";
  // Konum satırı çalışma ekranının ayetini gösterir; kart ekranlarında
  // yanıltıcı olur (kart başka ayetten gelir, satır sabit kalırdı).
  el("konum").hidden = sekme !== "calisma";

  document.querySelectorAll(".sekmeler button").forEach((b) => {
    b.classList.toggle("aktif", b.dataset.sekme === sekme);
  });

  if (onceki === "kart") kartDurumu = null;

  if (sekme === "kart") await kartCalismayaBasla();
  else if (sekme === "nadir") await nadirCalismayaBasla();
}

// --- kart çalışması --------------------------------------------------------
//
// Havuz: hata kayıtları, meal_farki hariç ve "bu kartı çıkar" denmemiş
// olanlar. Aynı (sure, ayet, kelime_sira) için birden çok kayıt TEK
// karta birleşir — açıklamalar alt alta, doğru hali en son kayıttan.
// Vade/kuyruk YOK; her seçimde ağırlıklı rastgele 15 kart çekilir.

const KART_CARPANI = { bilemedim: 2.0, zorlandim: 1.3, biliyordum: 0.6 };

async function kartHavuzuOlustur() {
  const uygunHatalar = (await kayit.hepsi("hata"))
    .filter((h) => h.kelime_sira != null && h.kategori !== "meal_farki" && !h.kart_disi)
    .sort((a, b) => new Date(a.tarih) - new Date(b.tarih));

  const gruplar = new Map();
  for (const h of uygunHatalar) {
    const anahtar = `${h.sure}:${h.ayet}:${h.kelime_sira}`;
    if (!gruplar.has(anahtar)) {
      gruplar.set(anahtar, { sure: h.sure, ayet: h.ayet, kelime_sira: h.kelime_sira, kayitlar: [] });
    }
    gruplar.get(anahtar).kayitlar.push(h);
  }

  const kartlar = [];
  for (const [anahtar, g] of gruplar) {
    const tekrarAnahtarlari = await kelimeTekrarAnahtarlari(g.sure, g.ayet, g.kelime_sira);
    const sonKayit = g.kayitlar[g.kayitlar.length - 1];
    kartlar.push({
      anahtar,
      sure: g.sure,
      ayet: g.ayet,
      kelime_sira: g.kelime_sira,
      hataIdler: g.kayitlar.map((h) => h.id),
      aciklamalar: g.kayitlar.map((h) => h.aciklama).filter(Boolean),
      dogruHali: sonKayit.dogru_hali || sonKayit.aciklama || "",
      tekrarAnahtarlari,
    });
  }
  return kartlar;
}

// kök (ya da kök'süz kelimelerde yapısal grup — bkz.
// kelimeTekrarAnahtarlari) başına kaç FARKLI ayette hata kaydı var —
// TÜM geçmişe bakar, kart_disi ile filtrelenmez (bu bir zorluk
// sinyali, havuz üyeliği değil). meal_farki hariç: o gerçek bir hata
// değil, "zorluk" sinyaline katılmamalı.
async function kokAyetSayaci() {
  const tumHata = (await kayit.hepsi("hata"))
    .filter((h) => h.kelime_sira != null && h.kategori !== "meal_farki");
  const kokAyetler = new Map();
  for (const h of tumHata) {
    const anahtarlar = await kelimeTekrarAnahtarlari(h.sure, h.ayet, h.kelime_sira);
    for (const anahtar of anahtarlar) {
      if (!kokAyetler.has(anahtar)) kokAyetler.set(anahtar, new Set());
      kokAyetler.get(anahtar).add(`${h.sure}:${h.ayet}`);
    }
  }
  return kokAyetler;
}

async function kartAgirlikliSecim(adet, haricAnahtarlar) {
  const havuz = (await kartHavuzuOlustur()).filter((k) => !haricAnahtarlar.has(k.anahtar));
  if (!havuz.length) return [];

  const kokAyetler = await kokAyetSayaci();
  const tumGecmis = await kayit.hepsi("kart_gecmisi");

  const agirlikli = havuz.map((k) => {
    // Birden çok anahtarı varsa (ör. REM·ACC) en güçlü sinyali kullan.
    const kokTekrar = k.tekrarAnahtarlari.reduce((en, anahtar) => {
      const ayetSeti = kokAyetler.get(anahtar);
      return ayetSeti ? Math.max(en, ayetSeti.size - 1) : en;
    }, 0);
    const ilgiliGecmis = tumGecmis
      .filter((g) => k.hataIdler.includes(g.hata_id))
      .sort((a, b) => new Date(b.tarih) - new Date(a.tarih));
    let gunGecti = 30;
    let carpan = 1.0;
    if (ilgiliGecmis.length) {
      gunGecti = Math.max(0, Math.floor(
        (Date.now() - new Date(ilgiliGecmis[0].tarih)) / 86400000));
      carpan = KART_CARPANI[ilgiliGecmis[0].sonuc] ?? 1.0;
    }
    const agirlik = (1 + kokTekrar) * Math.min(gunGecti, 30) * carpan;
    return { kart: k, agirlik: Math.max(agirlik, 0.0001) };
  });

  const secilenler = [];
  const kalan = agirlikli.slice();
  const n = Math.min(adet, kalan.length);
  for (let i = 0; i < n; i++) {
    const toplam = kalan.reduce((s, x) => s + x.agirlik, 0);
    let esik = Math.random() * toplam;
    let idx = 0;
    while (idx < kalan.length - 1 && esik > kalan[idx].agirlik) {
      esik -= kalan[idx].agirlik;
      idx++;
    }
    secilenler.push(kalan[idx].kart);
    kalan.splice(idx, 1);
  }
  return secilenler;
}

let kartDurumu = null;

async function kartCalismayaBasla() {
  kartDurumu = {
    kuyruk: [], indeks: 0, aktifKart: null,
    gosterilenler: new Set(),
    sonuclar: { bilemedim: 0, zorlandim: 0, biliyordum: 0 },
  };
  await kartYeniParti();
}

async function kartYeniParti() {
  const yeniler = await kartAgirlikliSecim(15, kartDurumu.gosterilenler);
  el("kart-ozet").hidden = true;
  if (!yeniler.length) {
    el("kart-govde").hidden = true;
    el("kart-bos").hidden = false;
    el("kart-ilerleme").textContent = "";
    return;
  }
  el("kart-bos").hidden = true;
  yeniler.forEach((k) => kartDurumu.gosterilenler.add(k.anahtar));
  kartDurumu.kuyruk = yeniler;
  kartDurumu.indeks = 0;
  await kartGoster();
}

async function kartGoster() {
  if (kartDurumu.indeks >= kartDurumu.kuyruk.length) {
    return kartOturumOzetiGoster();
  }
  el("kart-govde").hidden = false;
  const kart = kartDurumu.kuyruk[kartDurumu.indeks];
  kartDurumu.aktifKart = kart;
  el("kart-ilerleme").textContent =
    `Kart ${kartDurumu.indeks + 1} / ${kartDurumu.kuyruk.length}`
    + ` · ${kartKonumYazisi(kart.sure, kart.ayet)}`;

  const veri = await sureYukle(kart.sure);
  const a = veri.ayetler.find((x) => x.a === kart.ayet);
  const arapca = el("kart-arapca");
  arapca.textContent = "";
  const parca = document.createDocumentFragment();
  a.p.forEach((p) => {
    const span = document.createElement("span");
    span.className = p[0] === 0 ? "isaret" : "kelime" + (p[2] === kart.kelime_sira ? " kart-hedef" : "");
    span.textContent = p[1];
    parca.appendChild(span);
    parca.appendChild(document.createTextNode(" "));
  });
  arapca.appendChild(parca);

  el("kart-arka").hidden = true;
  el("kart-cevir").hidden = false;

  const { kok, lemma, vf } = await kelimeMorfolojisi(kart.sure, kart.ayet, kart.kelime_sira);
  const meal = await kelimeMeali(kart.sure, kart.ayet, kart.kelime_sira);
  el("kart-dogrusu").textContent = meal || kart.dogruHali || "(kaydedilmemiş)";

  morfolojiGoster("kart-morfoloji", kok, lemma, vf);

  const sandigin = el("kart-sandigin");
  sandigin.textContent = "";
  if (kart.aciklamalar.length) {
    kart.aciklamalar.forEach((ac, i) => {
      if (i > 0) sandigin.appendChild(document.createElement("br"));
      sandigin.appendChild(document.createTextNode(ac));
    });
  } else {
    sandigin.textContent = "(not yok)";
  }

  mealleriDoldur("kart-mealler", a.m);
}

function kartOturumOzetiGoster() {
  el("kart-govde").hidden = true;
  el("kart-ozet").hidden = false;
  const s = kartDurumu.sonuclar;
  const toplam = s.bilemedim + s.zorlandim + s.biliyordum;
  el("kart-ozet-metin").textContent = toplam
    ? `${toplam} kart, ${s.biliyordum} tanesi biliniyordu.`
    : "Bu oturumda kart değerlendirilmedi.";
}

async function kartDegerlendir(sonuc) {
  const kart = kartDurumu.aktifKart;
  const tarih = simdi();
  for (const hataId of kart.hataIdler) {
    await kayit.ekle("kart_gecmisi", { hata_id: hataId, tarih, sonuc });
  }
  kartDurumu.sonuclar[sonuc] = (kartDurumu.sonuclar[sonuc] || 0) + 1;
  kartDurumu.indeks++;
  await kartGoster();
}

async function kartCikar() {
  const kart = kartDurumu.aktifKart;
  const tumHata = await kayit.hepsi("hata");
  for (const h of tumHata) {
    if (kart.hataIdler.includes(h.id)) {
      await kayit.guncelle("hata", { ...h, kart_disi: true });
    }
  }
  kartDurumu.indeks++;
  await kartGoster();
}

function kartKapat() {
  kartDurumu = null;
  sekmeGoster("calisma");
}

// --- nadir kelimeler --------------------------------------------------------
//
// Kart çalışmasından TAMAMEN bağımsız: hata kaydına değil, kökün
// Kur'an'daki toplam geçme sayısına dayanır. Havuz TÜM Kur'an'daki
// kelime meali olan oluşumlar — ayetin çevrilip çevrilmediğine
// bakılmaksızın. Ağırlık 1/frekans^üstel: sabit bir eşik yok, ne kadar
// nadirse o kadar sık çıkar; üstel zorluk seçimiyle değişir. Hafıza/
// tekrar kaydı tutulmaz.

/* Morfoloji verisindeki "bab" alanı yalnızca bir sayı (1-11). Sayının
   kendisi hiçbir şey anlatmıyor; asıl işe yarayan, o babın KALIBI.
   Kalıplar فعل köküyle yazılır — kalıbı gören, kendi kelimesini o
   kalıba oturtabilir. Roma rakamı da kalıyor: dilbilgisi kitapları
   babları böyle anıyor. */
const BAB_KALIPLARI = {
  "1": ["فَعَلَ", "I"],
  "2": ["فَعَّلَ", "II"],
  "3": ["فَاعَلَ", "III"],
  "4": ["أَفْعَلَ", "IV"],
  "5": ["تَفَعَّلَ", "V"],
  "6": ["تَفَاعَلَ", "VI"],
  "7": ["اِنْفَعَلَ", "VII"],
  "8": ["اِفْتَعَلَ", "VIII"],
  "9": ["اِفْعَلَّ", "IX"],
  "10": ["اِسْتَفْعَلَ", "X"],
  "11": ["اِفْعَالَّ", "XI"],
  "12": ["اِفْعَوْعَلَ", "XII"],
};

/* Arapça parçaları KENDİ span'ında çiziyoruz: gövde yazı tipi
   (Georgia) Arapça'yı sistem yedeğine düşürüyor, harekeli kalıplar
   orada okunmuyordu. */
/* --- skor -----------------------------------------------------------------
 *
 * İki ayrı soru, birbirine karışmayan iki sayı:
 *
 * 1. Kur'an'daki kelimelerin ne kadarı tanıdık? Çevirdiğin ayetlerde
 *    GÖRDÜĞÜN kökler, metindeki köklü kelimelerin yüzde kaçını
 *    karşılıyor. Yanlış çevirdiklerin de görülmüş sayılır; tek istisna
 *    "Kelimeyi hiç bilmiyordum" dediğin kökler (bkz. bilinmeyenKokler),
 *    yoksa sayı kendi kaydınla çelişirdi.
 * 2. Çevirirken ne sıklıkta yanılıyorsun? 100 kelimede hata kaydı.
 *
 * İkisi de KELİME sayar, ayet değil. Önceki sürüm "bütün kökleri
 * tanıdık AYET" oranını veriyordu ve ayet uzunluğuna göre yanlıydı:
 * aynı havuzla (gerçek kullanım, 104 ayet / 243 kök) 1-3 kelimelik
 * ayetlerin %31'i geçiyor, 26+ kelimelik ayetlerin %0'ı — oysa tanıdık
 * kelime oranı her uzunlukta %52-65. Sapma hep aynı yönde olduğu için
 * kısa ve uzun ayetler birbirini dengelemiyordu da.
 *
 * Kökü olmayan kelimeler (edat, zamir, özel ad — metnin %35'i) paydada
 * YOK. Bilinmiş sayılsalardı hiç çalışmamış biri %35'ten başlardı.
 *
 * Toplam 50.269: iki kök taşıyan tek kelime (20:94 يَبْنَؤُمَّ) her
 * kökünde bir kez sayılıyor.
 */
/* "Kelimeyi hiç bilmiyordum" denen kökler görülmüş olsa da tanıdık
   sayılmaz. Kök başına EN SON kanıt belirler: o kayıttan sonra kökün
   herhangi bir kartında "biliyordum" demek kökü geri getirir, yeni bir
   "bilmiyordum" kaydı ya da sonraki "bilemedim/zorlandım" yine düşürür.
   "Bu kartı çıkar" denmiş kayıt öğrenilmiş sayılır. */
async function bilinmeyenKokler(hatalar) {
  const bilmiyordum = new Map();   // kök -> son "bilmiyordum" kaydının tarihi
  const hataKokleri = new Map();   // hata id -> kökler
  for (const h of hatalar) {
    if (h.kelime_sira == null || h.kategori === "meal_farki") continue;
    const { kok } = await kelimeMorfolojisi(h.sure, h.ayet, h.kelime_sira);
    if (!kok) continue;
    const kokler = kok.split("·");
    hataKokleri.set(h.id, kokler);
    if (h.kategori !== "kok_bilmiyorum" || h.kart_disi) continue;
    for (const k of kokler) {
      if (!bilmiyordum.has(k) || h.tarih > bilmiyordum.get(k)) bilmiyordum.set(k, h.tarih);
    }
  }
  const sonKart = new Map();       // kök -> en son kart sonucu
  for (const g of await kayit.hepsi("kart_gecmisi")) {
    for (const k of hataKokleri.get(g.hata_id) || []) {
      if (!sonKart.has(k) || g.tarih >= sonKart.get(k).tarih) sonKart.set(k, g);
    }
  }
  return new Set(Array.from(bilmiyordum.keys()).filter((k) => {
    const g = sonKart.get(k);
    return !(g && g.tarih >= bilmiyordum.get(k) && g.sonuc === "biliyordum");
  }));
}

async function skorHesapla() {
  const ceviriler = await kayit.hepsi("ceviri");
  if (!ceviriler.length) return null;
  const frekans = await kokFrekansYukle();

  const ayetler = new Set(ceviriler.map((c) => `${c.sure}:${c.ayet}`));
  const gorulen = new Set();
  for (const anahtar of ayetler) {
    const [sure, ayet] = anahtar.split(":").map(Number);
    const a = (await sureYukle(sure)).ayetler.find((x) => x.a === ayet);
    if (!a) continue;
    a.k.forEach(([kok]) => {
      if (kok) kok.split("·").forEach((k) => gorulen.add(k));
    });
  }

  const hatalar = await kayit.hepsi("hata");
  const bilinmeyen = await bilinmeyenKokler(hatalar);
  let tanidik = 0, toplam = 0, dusen = 0;
  for (const kok in frekans) {
    toplam += frekans[kok];
    if (!gorulen.has(kok)) continue;
    if (bilinmeyen.has(kok)) dusen++;
    else tanidik += frekans[kok];
  }
  return {
    tanidik, toplam, dusen,
    kok: gorulen.size, kokToplam: Object.keys(frekans).length,
    ayet: ayetler.size,
    siklik: await hataSikligi(ceviriler, hatalar),
  };
}

/* Kendi değerlendirmene dayanan ek satır — yukarıdaki sayılara
   karışmaz. Hata kaydı düştüğün kök/kalıplar içinde, son kart sonucu "biliyordum"
   olanların oranı. kelimeTekrarAnahtarlari ile aynı anahtarları
   kullanır, yoksa kasem/vurgu edatı gibi köksüz kalıplar bu sayıya
   hiç girmezdi. */
async function kartSkoru() {
  const hatalar = (await kayit.hepsi("hata"))
    .filter((h) => h.kelime_sira != null && h.kategori !== "meal_farki");
  if (!hatalar.length) return null;
  const gecmis = await kayit.hepsi("kart_gecmisi");
  const sonSonuc = new Map();
  for (const g of gecmis.sort((a, b) => (a.tarih < b.tarih ? -1 : 1))) {
    sonSonuc.set(g.hata_id, g.sonuc);
  }
  const durum = new Map();          // anahtar -> biliyor mu
  for (const h of hatalar) {
    const anahtarlar = await kelimeTekrarAnahtarlari(h.sure, h.ayet, h.kelime_sira);
    if (!anahtarlar.length) continue;
    const biliyor = sonSonuc.get(h.id) === "biliyordum";
    for (const anahtar of anahtarlar) {
      durum.set(anahtar, (durum.get(anahtar) || false) || biliyor);
    }
  }
  if (!durum.size) return null;
  let biliniyor = 0;
  durum.forEach((v) => { if (v) biliniyor++; });
  return { biliniyor, toplam: durum.size };
}

async function skorGoster() {
  const kutu = el("skor-kutusu");
  const skor = await skorHesapla();
  el("skor-yok").hidden = !!skor;
  el("skor-govde").hidden = !skor;
  if (skor) {
    const sayi = (n) => n.toLocaleString("tr-TR");
    const ondalikli = (n) => n.toLocaleString("tr-TR",
      { minimumFractionDigits: 1, maximumFractionDigits: 1 });

    el("skor-tanidik").textContent =
      "%" + ondalikli((100 * skor.tanidik) / skor.toplam);
    el("skor-tanidik-adet").textContent =
      `${sayi(skor.toplam)} kelimenin ${sayi(skor.tanidik)} tanesi`;

    el("skor-dusen").textContent =
      skor.dusen ? ` Şu an ${skor.dusen} kök bu yüzden dışarıda.` : "";

    el("skor-hata").textContent = ondalikli(skor.siklik.yuzKelimede);
    el("skor-hata-adet").textContent =
      `Çevirdiğin ${sayi(skor.siklik.kelime)} kelimede`
      + ` ${sayi(skor.siklik.hata)} hata kaydın var.`;

    el("skor-gecmis").textContent =
      `Şimdiye kadar ${skor.ayet} ayet çevirdin. Kur'an'daki`
      + ` ${sayi(skor.kokToplam)} kökün ${skor.kok} tanesini görmüş oldun.`;

    const kart = await kartSkoru();
    el("skor-kart").hidden = !kart;
    if (kart) {
      el("skor-kart").textContent =
        `Hata kaydı düştüğün ${kart.toplam} kök/kalıptan ${kart.biliniyor}`
        + " tanesinde son kart sonucun \u201Cbiliyordum\u201D oldu."
        + " Bu senin kendi değerlendirmen, ölçüm değil.";
    }
  }
  kutu.showModal();
}

/* Dört meali yan yana çizer. İki kart ekranı da aynı .mealler
   ızgarasını kullanıyor, çalışma ekranındakiyle aynı görünüyor. */
function mealleriDoldur(kapId, mealler) {
  const kap = el(kapId);
  kap.textContent = "";
  mealler.forEach((metin, i) => {
    const d = document.createElement("div");
    d.className = "meal";
    const h = document.createElement("h3");
    h.textContent = MEAL_ADLARI[i];
    const p = document.createElement("p");
    p.textContent = metin;
    d.appendChild(h);
    d.appendChild(p);
    kap.appendChild(d);
  });
}

/* HTML'e gömülecek metni kaçışlar. Anki dışa aktarımının hem kendisi
   hem de babYazisi() bunu kullanıyor — üst düzeyde tek bir yerde
   tanımlı olması gerekiyor, ikisi de aynı işlevi paylaşıyor. */
function kacis(t) {
  return String(t)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/\t/g, " ").replace(/\n/g, "<br>");
}

/* Anki dışa aktarımı için aynı gösterim, HTML metni olarak. */
function babYazisi(vf) {
  return vf.split("·").map((n) => {
    const kalip = BAB_KALIPLARI[n.trim()];
    if (!kalip) return kacis(n);
    return `<span dir="rtl">${kacis(kalip[0])}</span> (${kalip[1]})`;
  }).join(" · ");
}

function morfolojiGoster(alanId, kok, lemma, vf) {
  const alan = el(alanId);
  alan.textContent = "";

  // Her Arapça öbek KENDİ <bdi>'sinde: satır soldan sağa akarken
  // araya giren Arapça, yanındaki parantezi/noktayı kendi tarafına
  // çekip sırayı bozabiliyor. bdi o öbeği yalıtıyor.
  const arapcaOge = (metin) => {
    const b = document.createElement("bdi");
    b.className = "arabi";
    b.lang = "ar";
    b.textContent = metin;
    return b;
  };

  const alanlar = [];
  if (kok) alanlar.push(["Kök", [arapcaOge(kok)]]);
  if (lemma) alanlar.push(["Lemma", [arapcaOge(lemma)]]);
  if (vf) {
    // Veride bir kelimenin tek babı var; yine de birden çoğuna
    // hazırlıklı (kelime_morfolojisi "·" ile birleştiriyor).
    const ogeler = [];
    vf.split("·").forEach((n, i) => {
      if (i) ogeler.push(document.createTextNode(" · "));
      const kalip = BAB_KALIPLARI[n.trim()];
      if (!kalip) { ogeler.push(document.createTextNode(n)); return; }
      const kap = document.createElement("bdi");
      kap.appendChild(arapcaOge(kalip[0]));
      kap.appendChild(document.createTextNode(" (" + kalip[1] + ")"));
      ogeler.push(kap);
    });
    alanlar.push(["Bab", ogeler]);
  }

  alanlar.forEach(([etiket, ogeler], i) => {
    alan.appendChild(document.createTextNode((i ? " · " : "") + etiket + ": "));
    ogeler.forEach((o) => alan.appendChild(o));
  });
}

const NADIR_USTEL = { orta: 0.5, zor: 1, cok_zor: 2 };

let kokFrekanslari = null;
let nadirHavuzu = null;
const nadirGosterilenler = new Set();

function nadirZorlukYukle() {
  try {
    const deger = localStorage.getItem("nadir-zorluk");
    if (deger && NADIR_USTEL[deger] != null) return deger;
  } catch (e) { /* localStorage kapalıysa (özel gezinti vb.) yok say */ }
  return "zor";
}

function nadirZorlukKaydet(deger) {
  try { localStorage.setItem("nadir-zorluk", deger); } catch (e) { /* yok say */ }
}

let nadirZorluk = nadirZorlukYukle();

async function kokFrekansYukle() {
  if (kokFrekanslari) return kokFrekanslari;
  const cevap = await fetch("veri/kok-frekans.json");
  if (!cevap.ok) throw new Error("Kök frekans verisi bulunamadı.");
  kokFrekanslari = await cevap.json();
  return kokFrekanslari;
}

async function nadirHavuzuOlustur() {
  if (nadirHavuzu) return nadirHavuzu;
  const frekans = await kokFrekansYukle();
  const dizin = await dizinYukle();
  const sureler = await Promise.all(dizin.map((s) => sureYukle(s.no)));

  const havuz = [];
  sureler.forEach((veri, i) => {
    const sureNo = dizin[i].no;
    veri.ayetler.forEach((a) => {
      a.p.forEach((p) => {
        if (p[0] !== 1) return;
        const sira = p[2];
        const meal = (a.km || [])[sira - 1];
        const morf = (a.k || [])[sira - 1];
        const kok = morf && morf[0];
        if (!meal || !kok || !frekans[kok]) return;
        havuz.push({ sure: sureNo, ayet: a.a, sira, frekans: frekans[kok] });
      });
    });
  });
  nadirHavuzu = havuz;
  return havuz;
}

function nadirAgirlikliSecim(havuz) {
  const ustel = NADIR_USTEL[nadirZorluk] ?? 1;
  const aday = havuz.filter(
    (x) => !nadirGosterilenler.has(`${x.sure}:${x.ayet}:${x.sira}`));
  // Havuzdaki her şey bu oturumda gösterildiyse baştan başla.
  const kaynak = aday.length ? aday : havuz;
  if (!aday.length) nadirGosterilenler.clear();

  const agirliklar = kaynak.map((x) => 1 / Math.pow(x.frekans, ustel));
  const toplam = agirliklar.reduce((s, a) => s + a, 0);
  let esik = Math.random() * toplam;
  let idx = 0;
  while (idx < kaynak.length - 1 && esik > agirliklar[idx]) {
    esik -= agirliklar[idx];
    idx++;
  }
  return kaynak[idx];
}

async function nadirCalismayaBasla() {
  el("nadir-govde").hidden = true;
  el("nadir-bos").hidden = true;
  nadirGosterilenler.clear();

  document.querySelectorAll('input[name="nadir-zorluk"]').forEach((r) => {
    r.checked = r.value === nadirZorluk;
  });

  const ilkKurulum = !nadirHavuzu;
  el("nadir-yukleniyor").hidden = !ilkKurulum;
  await nadirHavuzuOlustur();
  el("nadir-yukleniyor").hidden = true;
  await nadirYeniKelime();
}

async function nadirYeniKelime() {
  const havuz = await nadirHavuzuOlustur();
  if (!havuz.length) {
    el("nadir-govde").hidden = true;
    el("nadir-bos").hidden = false;
    return;
  }
  el("nadir-bos").hidden = true;
  el("nadir-govde").hidden = false;

  const secilen = nadirAgirlikliSecim(havuz);
  nadirGosterilenler.add(`${secilen.sure}:${secilen.ayet}:${secilen.sira}`);

  el("nadir-konum").textContent = kartKonumYazisi(secilen.sure, secilen.ayet);

  const veri = await sureYukle(secilen.sure);
  const a = veri.ayetler.find((x) => x.a === secilen.ayet);
  const arapca = el("nadir-arapca");
  arapca.textContent = "";
  const parca = document.createDocumentFragment();
  a.p.forEach((p) => {
    const span = document.createElement("span");
    span.className = p[0] === 0 ? "isaret" : "kelime" + (p[2] === secilen.sira ? " kart-hedef" : "");
    span.textContent = p[1];
    parca.appendChild(span);
    parca.appendChild(document.createTextNode(" "));
  });
  arapca.appendChild(parca);

  el("nadir-arka").hidden = true;
  el("nadir-cevir").hidden = false;

  const { kok, lemma, vf } = await kelimeMorfolojisi(secilen.sure, secilen.ayet, secilen.sira);
  el("nadir-dogrusu").textContent = await kelimeMeali(secilen.sure, secilen.ayet, secilen.sira);

  morfolojiGoster("nadir-morfoloji", kok, lemma, vf);

  // Mealler kelime kelime hizalı değil, o yüzden içlerinde ilgili
  // kelimeyi vurgulamıyoruz — yanlış yeri işaretleme riski var.
  mealleriDoldur("nadir-mealler", a.m);
}

async function ankiAktar() {
  const hatalar = (await kayit.hepsi("hata"))
    .filter((h) => h.kelime_sira != null)
    .sort((a, b) => a.sure - b.sure || a.ayet - b.ayet || a.kelime_sira - b.kelime_sira);
  if (!hatalar.length) {
    return bilgiGoster("Kart yok",
      "Kelimeye bağlı hata kaydın yok — aktarılacak bir şey bulunamadı.");
  }
  const satirlar = ["#separator:tab", "#html:true"];
  for (const h of hatalar) {
    const veri = await sureYukle(h.sure);
    const a = veri.ayetler.find((x) => x.a === h.ayet);
    if (!a) continue;
    const kelimeler = [];
    a.p.forEach((p) => {
      if (p[0] !== 1) return;
      if (kelimeler.length && kelimeler[kelimeler.length - 1].sira === p[2]) {
        kelimeler[kelimeler.length - 1].metin += " " + p[1];
      } else {
        kelimeler.push({ sira: p[2], metin: p[1] });
      }
    });
    const kelime = h.kelime
      || (kelimeler.find((k) => k.sira === h.kelime_sira) || {}).metin || "";
    const icinde = kelimeler.map((k) => k.sira === h.kelime_sira
      ? `<b>${kacis(k.metin)}</b>` : kacis(k.metin)).join(" ");
    const konum = `${sureBilgisi(h.sure).ad_tr} ${h.sure}:${h.ayet}`;
    const on = `<div dir="rtl" style="font-size:2em">${kacis(kelime)}</div>`
      + `<div style="color:#888;font-size:0.8em">${kacis(konum)} · kelime ${h.kelime_sira}</div>`
      + `<div dir="rtl" style="font-size:1.1em;margin-top:0.6em">${icinde}</div>`;

    const m = (a.k || [])[h.kelime_sira - 1] || ["", "", ""];
    const arka = [];
    if (m[0]) arka.push(`Kök: <span dir="rtl">${kacis(m[0])}</span>`);
    if (m[1]) arka.push(`Lemma: <span dir="rtl">${kacis(m[1])}</span>`);
    // Anki kartında da sayı değil kalıbın kendisi (bkz. BAB_KALIPLARI)
    if (m[2]) arka.push(`Bab: ${babYazisi(m[2])}`);
    arka.push(`Kategori: ${kacis(KATEGORI_ADI[h.kategori] || h.kategori)}`);
    if (h.dogru_hali) arka.push(`<br>Doğrusu: ${kacis(h.dogru_hali)}`);
    if (h.aciklama) arka.push(`<br>Kendi notum: ${kacis(h.aciklama)}`);
    satirlar.push(on + "\t" + arka.join("<br>"));
  }
  dosyaIndir(`anki-${simdi().slice(0, 10)}.txt`,
    satirlar.join("\n") + "\n", "text/plain");
  await bilgiGoster("Anki dosyası hazır",
    `${satirlar.length - 2} kart yazıldı. Anki'de: Dosya > İçe Aktar.`);
}

// --- gezinme formu --------------------------------------------------------

function hedefiCoz() {
  const sureHam = el("atla-sure").value.trim();
  const ayetHam = el("atla-ayet").value.trim();
  const birlesik = sureHam.match(/^(\d+)\s*[:/.,\-\s]\s*(\d+)$/);
  if (birlesik) return { sure: +birlesik[1], ayet: +birlesik[2], ham: sureHam };
  const ham = `sure kutusu: "${sureHam}", ayet kutusu: "${ayetHam}"`;
  if (!/^\d+$/.test(sureHam) || !/^\d+$/.test(ayetHam)) {
    return { hata: "Kutulara yalnızca rakam yaz.", ham };
  }
  return { sure: +sureHam, ayet: +ayetHam, ham };
}

// --- bağlama --------------------------------------------------------------

el("ceviri-kaydet").addEventListener("click", ceviriKaydet);
el("meal-goster").addEventListener("click", mealleriGoster);
el("kontrol-ettim").addEventListener("click", kontrolEttim);
el("hata-form").addEventListener("submit", hataKaydet);
el("hata-iptal").addEventListener("click", hataFormuKapat);
el("onceki").addEventListener("click", () => {
  const h = oncekiAyet();
  // Odak, ayet yüklenmesini BEKLEMEDEN, dokunuşun kendisiyle aynı anda
  // taşınıyor: mobil tarayıcılar bir await'ten sonra artık "kullanıcı
  // dokunuşu" saymayıp odak değişimini yok sayabiliyor.
  if (h) { el("ceviri-metin").focus({ preventScroll: true }); ayetYukle(h.sure, h.ayet); }
});
el("sonraki").addEventListener("click", () => {
  const h = sonrakiAyet();
  if (h) { el("ceviri-metin").focus({ preventScroll: true }); ayetYukle(h.sure, h.ayet); }
});
el("atla-form").addEventListener("submit", (o) => {
  o.preventDefault();
  const hedef = hedefiCoz();
  if (hedef.hata) return gezinmeHatasi(hedef.hata + "  [" + hedef.ham + "]");
  if (hedef.sure < 1 || hedef.sure > 114) {
    return gezinmeHatasi("Sure 1 ile 114 arasında olmalı.  [" + hedef.ham + "]");
  }
  el("ceviri-metin").focus({ preventScroll: true });
  bekleniyorGoster(`Gidiliyor: ${hedef.sure}:${hedef.ayet} …`);
  ayetYukle(hedef.sure, hedef.ayet);
});
el("disa-aktar").addEventListener("click", disaAktar);
el("anki-aktar").addEventListener("click", ankiAktar);
el("skor-ac").addEventListener("click", skorGoster);
el("skor-kapat").addEventListener("click", () => el("skor-kutusu").close());
document.querySelectorAll(".sekmeler button").forEach((b) => {
  b.addEventListener("click", () => sekmeGoster(b.dataset.sekme));
});
el("kart-cevir").addEventListener("click", () => {
  el("kart-arka").hidden = false;
  el("kart-cevir").hidden = true;
});
el("kart-bilemedim").addEventListener("click", () => kartDegerlendir("bilemedim"));
el("kart-zorlandim").addEventListener("click", () => kartDegerlendir("zorlandim"));
el("kart-biliyordum").addEventListener("click", () => kartDegerlendir("biliyordum"));
el("kart-cikar").addEventListener("click", (olay) => { olay.preventDefault(); kartCikar(); });
el("kart-daha").addEventListener("click", kartYeniParti);
el("kart-bitir").addEventListener("click", kartKapat);
el("nadir-cevir").addEventListener("click", () => {
  el("nadir-arka").hidden = false;
  el("nadir-cevir").hidden = true;
});
el("nadir-sonraki").addEventListener("click", nadirYeniKelime);

// Tanıtım, "bir daha gösterme" işaretlenene kadar her açılışta çıkar.
// Sadece kapatmak yetmiyor: refleksle kapatan biri yöntemi hiç
// okumadan aracı kullanmaya başlamasın. Tercih localStorage'da —
// çeviri/hata kayıtlarıyla ilgisi yok, yedeklenmesi gerekmez.
(function tanitim() {
  let gizle = false;
  try { gizle = localStorage.getItem("tanitim-gizle") === "1"; } catch (e) { /* yok say */ }
  el("tanitim").hidden = gizle;
  el("tanitim-kapat").addEventListener("click", () => {
    el("tanitim").hidden = true;
    if (!el("tanitim-gizle").checked) return;
    try { localStorage.setItem("tanitim-gizle", "1"); } catch (e) { /* yok say */ }
  });
})();
document.querySelectorAll('input[name="nadir-zorluk"]').forEach((r) => {
  r.addEventListener("change", () => {
    if (r.checked) { nadirZorluk = r.value; nadirZorlukKaydet(r.value); }
  });
});
el("ice-aktar").addEventListener("click", () => el("dosya-sec").click());
el("dosya-sec").addEventListener("change", (o) => {
  const d = o.target.files[0];
  o.target.value = "";
  if (d) iceAktarDosya(d);
});

// --- açılış ---------------------------------------------------------------

async function baslat() {
  vt = await vtAc();
  await dizinYukle();
  let sure = 1, ayet = 1;
  try {
    const son = localStorage.getItem("son-ayet");
    if (son && /^\d+:\d+$/.test(son)) {
      const [s, a] = son.split(":").map(Number);
      sure = s; ayet = a;
    }
  } catch (e) { /* yok say */ }
  await ayetYukle(sure, ayet);
  // Sürüm satırı: sürüm adı görünür, yapı numarası dokununca açılır.
  // Telefonda fareyle üstüne gelmek yok; bir sorun bildirileceği zaman
  // hangi yapının çalıştığını söyleyebilmek gerekiyor.
  const surumSatiri = el("surum-satiri");
  if (surumSatiri) {
    const ad = surumSatiri.textContent;
    surumSatiri.title = "yapı " + KURAN_SURUM;
    surumSatiri.addEventListener("click", () => {
      surumSatiri.textContent = surumSatiri.textContent === ad
        ? ad + " · yapı " + KURAN_SURUM : ad;
    });
  }
  window.__arayuzHazir = true;
}

async function kurulumDurumuGuncelle() {
  const alan = el("kurulum-durumu");
  if (!("caches" in window)) { alan.textContent = ""; return; }

  const onbellek = await caches.open("kuran-" + KURAN_SURUM).catch(() => null);
  if (!onbellek) { alan.className = ""; alan.textContent = ""; return; }

  const anahtarlar = await onbellek.keys();
  // KABUK'ta 14 giriş ("./" ve "./index.html" ayrı sayılır) + 114 sure
  // dosyası = 128. Eşik bir dosya AŞAĞIDA tutuluyor: veri dosyaları
  // tek tek ve hatayı yutarak ekleniyor, biri düşerse gösterge sonsuza
  // kadar "kuruluyor"da kalmasın. sw.js'in KABUK listesi değişirse
  // burası da güncellenmeli.
  // Kalıcı gösterge: mesaj kaçırılsa bile sayfa her açıldığında buradan
  // kontrol edilebilir, geçici bir bildirime güvenilmiyor.
  const TOPLAM = 127;
  if (anahtarlar.length >= TOPLAM) {
    alan.className = "hazir";
    alan.textContent = "çevrimdışı hazır";
  } else if (anahtarlar.length > 0) {
    alan.className = "calisiyor";
    alan.textContent = `çevrimdışı için indiriliyor: ${anahtarlar.length}/${TOPLAM}`;
  } else {
    alan.className = "";
    alan.textContent = "";
  }
}

if ("serviceWorker" in navigator) {
  // Güncelleme, sekme AÇIKKEN arka planda tamamlanabiliyor: yeni SW
  // kurulup devreye girer ama açık sekme hâlâ eskisinin kontrolündeki
  // önbellek görünümünü taşıyor olabilir — elle yenilemeye gerek
  // kalmasın diye kontrol el değiştirince sayfa KENDİLİĞİNDEN bir kez
  // yenileniyor. yenilendiMi bayrağı sonsuz döngüyü engelliyor.
  let yenilendiMi = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (yenilendiMi) return;
    yenilendiMi = true;
    location.reload();
  });

  navigator.serviceWorker.register("sw.js").then((kayit) => {
    // Tarayıcılar güncelleme denetimini kendi haline bırakınca bazı
    // cihazlarda saatlerce ertelenebiliyor (Chrome'un varsayılan
    // sezgisi ~24 saatte bir). Burada sayfa her açıldığında ELLE ve
    // HEMEN denetim zorlanıyor; sw.js zaten no-store ile sunuluyor,
    // yani bu her zaman gerçek ağ isteği yapar.
    kayit.update();
    // Canlı ilerleme: kurulum sırasında SW'den gelen mesajlar
    navigator.serviceWorker.addEventListener("message", (o) => {
      if (!o.data || o.data.tur !== "kurulum") return;
      kurulumDurumuGuncelle();
    });
    // Kalıcı doğrulama: sayfa HER açıldığında CacheStorage'a bakılır.
    // Kurulum mesajı kaçırılmış olsa bile (sekme geç açıldıysa, kısa
    // "hazır" yazısı görülmeden kaybolduysa) durum buradan görülür.
    kurulumDurumuGuncelle();
    const izleyici = setInterval(async () => {
      await kurulumDurumuGuncelle();
      if (el("kurulum-durumu").className === "hazir") clearInterval(izleyici);
    }, 2000);
  }).catch(() => { /* service worker yoksa uygulama yine çalışır */ });
} else {
  el("kurulum-durumu").textContent = "";
}

baslat();
