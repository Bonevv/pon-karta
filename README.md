# PON Карта

[English below](#english)

Приложение за Android (и за браузър), в което си описваме оптичната мрежа: OLT, муфи, кутии, сплитери, кабели и клиенти, всичко върху карта.

Отваряш кутия и виждаш кой клиент на кой изход е и колко места има. Отваряш клиент и виждаш откъде взима, през коя муфа минава и до кой PON порт стига. Работи и без интернет. Ако сте няколко души, данните се събират на едно място и всеки вижда промените на другите.

Направено е за малък доставчик, който иска да знае къде му е мрежата, без да плаща за скъпа програма. Безплатно е, с лиценз MIT.

| Карта | Кутия | Път до OLT | По PON порт |
|---|---|---|---|
| ![](docs/02-karta.jpg) | ![](docs/03-kutia.jpg) | ![](docs/04-klient-pat.jpg) | ![](docs/05-pon-portove.jpg) |

| Добавяне | Откъде взима | Справки | Слоеве |
|---|---|---|---|
| ![](docs/06-dobavi.jpg) | ![](docs/07-forma.jpg) | ![](docs/08-spravki.jpg) | ![](docs/09-sloeve.jpg) |

## Какво може

- **Обекти:** OLT, ODF, шкаф, муфа, кутия, клиент, стълб, шахта, резерв кабел. Ненужните се скриват от настройките.
- **Откъде взима:** колкото знаете. Може само „от кутия К-15“, може и изход на сплитер, кабел, номер и цвят на влакното, заварки в муфата.
- **Сплитери** от 1:2 до 1:64, неравни (5/95 до 40/60), сплитер след сплитер.
- **Затихване:** смята очакваното ниво при всеки клиент и го сравнява с измереното. Червено, ако е много по-слабо. Снадки и ремонти по кабела влизат в сметката.
- **Авария:** посочвате скъсания кабел и веднага виждате кои клиенти са без интернет, с телефоните им. Пращате списъка по Viber. Ако не знаете къде е проблемът, отбелязвате кои клиенти звънят и приложението намира общото място по пътя им.
- **Проверка на мрежата:** какво липсва или не се връзва (клиент без изход, изход вързан два пъти, кабел без край и т.н.).
- **Схема на муфа или кутия** с цветовете на влакната, за печат.
- **Свободни изходи** по райони и най-близките до вас.
- **Планирано и неактивно:** планираното се рисува с пунктир.
- **Excel:** истински .xlsx с листове (кутии, клиенти, муфи, кутии с клиентите им), избирате колоните. Внос на клиенти от стара таблица.
- **Карта без интернет:** теглите районите си веднъж и после картата се вижда и без покритие.
- **QR етикети** за кутиите и сканиране на баркода на ONT.
- **Още:** снимки с GPS, трасета на кабелите, райони, търсене, справки, печат и PDF, кошче за изтритото (30 дни), архив, Google Earth, кадастър от АГКК.
- **Езици:** български и английски.

## Къде стоят данните

Всичко е в телефона и работи без интернет. За работа в екип избирате едно от четирите, при първото пускане или по-късно от Настройки:

| | Какво е | Подходящо за |
|---|---|---|
| **Само в телефона** | Нищо не се настройва. | Ако работите сам. Правете архив от време на време. |
| **Google Drive** | Скрипт в Google, данните са в папка във вашия Drive. | Повечето малки фирми. Безплатно. |
| **Собствен сървър** | Програма на ваш компютър или нает сървър (Node.js или Docker). | Ако искате данните да са само при вас. |
| **Supabase** | Безплатна база в интернет. | Ако не искате Google. Заспива след седмица без работа. |

Подробните стъпки за всяко са в приложението: Помощ, или бутонът „Как се настройва?“ до избора.

Ако смените мястото, нищо не се губи: при първата синхронизация всичко от телефона се качва на новото място.

## Инсталиране

**Телефон или таблет с Android 7 или по-нов:** свалете APK файла от [Releases](../../releases) и го отворете. Ако телефонът попита, разрешете инсталиране от този източник. След това приложението само проверява за нови версии и пита дали да ги сложи.

**Компютър (Linux, Windows, Mac):** уеб версията се отваря в браузъра (Chrome, Edge, Firefox). Ако е включена GitHub Pages страницата на хранилището, адресът е `https://<потребител>.github.io/pon-karta/`. В Chrome от менюто може да я инсталирате като отделна програма с икона. Собственият сървър също я показва на своя адрес.

## Ако сглобявате сами

Хранилището се сглобява от GitHub Actions. Всяко качване в `main` прави нов APK в Releases.

1. **Ключ за подписване.** Приложението трябва винаги да е подписано с един и същ ключ, иначе новата версия не се слага върху старата. Ключът не стои в хранилището. Направете си го веднъж:
   ```bash
   keytool -genkeypair -v -keystore ponkarta.keystore -alias ponkarta -keyalg RSA -keysize 2048 -validity 10000
   ```
   После в GitHub: Settings, Secrets and variables, Actions, New repository secret:
   - `PONKARTA_KEYSTORE_BASE64` е файлът, обърнат в текст (`base64 -w0 ponkarta.keystore`);
   - `PONKARTA_KEYSTORE_PASSWORD` е паролата.

   Пазете ключа и паролата и на друго място. Без Secrets сглобяването пак минава, но с временен ключ, само за проба.
2. **Уеб версия (по желание):** Settings, Pages, Source: GitHub Actions. Публикува се сама при промяна в `app/src/main/assets/www`.

На ваш компютър се сглобява с JDK 17 и Android SDK: `./gradlew assembleRelease`.

## Папките

- `app/` е Android приложението. Екраните и картата са уеб страница в `app/src/main/assets/www/`.
- `google-apps-script/Code.gs` е скриптът за Google Drive.
- `server/` е собственият сървър (Node.js, без допълнителни пакети, има и Docker).
- `supabase/pon-karta.sql` е базата за Supabase.
- `.github/workflows/` сглобява APK файла и публикува уеб версията.

## Технически

- Android 7+, Java, без външни библиотеки. Интерфейсът е в WebView. Картата е Leaflet 1.9.4 с OpenStreetMap, векторната е MapLibre GL 5 с OpenFreeMap.
- Данните в телефона са в IndexedDB. Синхронизацията праща само промените. При конфликт печели по-новата промяна.
- Кадастърът е от публичната INSPIRE услуга на АГКК. Търсенето на места е през Nominatim.
- Чужди библиотеки в проекта: Leaflet (BSD-2), MapLibre GL JS (BSD-3), maplibre-gl-leaflet (ISC), qrcode-generator (MIT). Лицензите им са до файловете в `lib/`.

## Лиценз

MIT, вижте [LICENSE](LICENSE). Може да го ползвате, променяте и споделяте свободно.

---

<a id="english"></a>

# PON Map (English)

PON Map (in Bulgarian PON Карта) is an Android app (and a web version) for documenting a fiber PON / FTTH network on a map: OLTs, splice closures, distribution boxes, splitters, cables and customers.

Open a box and you see which customer is on which splitter output and how many are free. Open a customer and you see where the signal comes from, which closure it passes through and which OLT PON port it ends at. It works offline. If there are several of you, the data is kept in one place and everyone sees the others' changes.

It was made for a small ISP that wants to know where its network is without paying for expensive software. Free, MIT licensed. The interface is in Bulgarian and English (Settings, Language).

## What it does

- **Objects:** OLT, ODF, cabinet, closure, box, customer, pole, manhole, cable slack. Types you do not use can be hidden.
- **Fed from:** as much as you know. Just "from box B-15", or down to the splitter output, cable, fiber number and colour and the splices in the closure.
- **Splitters** from 1:2 to 1:64, unbalanced (5/95 to 40/60), cascaded splitters.
- **Optical budget:** the expected level at every customer, compared with the measured one. Splices and repairs on a cable are included.
- **Outages:** tap the broken cable and see which customers are down, with their phone numbers, ready to share. If you do not know where the fault is, mark the customers who are calling and the app finds the last common point on their paths.
- **Network check**, **closure / box diagrams** with fiber colours, **free outputs** per area, **planned and inactive** objects (planned ones are dashed).
- **Excel:** real .xlsx export with sheets and a column chooser, and customer import from an old spreadsheet.
- **Offline map:** download your areas once and the map works without coverage.
- **QR labels** for boxes and ONT barcode scanning, photos with GPS, cable routes, reports, printing and PDF, a 30-day trash, backups, Google Earth export.

## Where the data is kept

Everything is on the phone and works offline. For a team, choose one of four options (on first start or later in Settings):

- **Only on this phone** – nothing to set up.
- **Google Drive** – a Google Apps Script, the data sits in a folder in your Drive. Free.
- **Own server** – a small Node.js program (or Docker) on your own computer or server.
- **Supabase** – a free online database, no Google needed.

Step-by-step instructions for each are in the app under Help. Switching later loses nothing: the next sync uploads everything from the phone to the new place.

## Install

**Android 7 or newer:** download the APK from [Releases](../../releases) and open it. After that the app checks for new versions by itself.

**Computer:** the web version runs in a browser. If GitHub Pages is enabled for the repository it is at `https://<user>.github.io/pon-karta/`, and Chrome can install it as an app. The own server also serves it.

## Building it yourself

GitHub Actions builds the APK on every push to `main` and publishes it in Releases. Create a signing key once (`keytool -genkeypair -keystore ponkarta.keystore -alias ponkarta -keyalg RSA -keysize 2048 -validity 10000`) and add two repository secrets: `PONKARTA_KEYSTORE_BASE64` (`base64 -w0 ponkarta.keystore`) and `PONKARTA_KEYSTORE_PASSWORD`. Without them the build still works, with a temporary key. For the web version set Settings, Pages, Source to GitHub Actions.

Locally: JDK 17 and the Android SDK, then `./gradlew assembleRelease`.

## License

MIT, see [LICENSE](LICENSE).
