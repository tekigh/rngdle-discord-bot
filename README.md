# 🎲 RNGdle League Bot

[Polski](#polski) · [English](#english)

Bot Discord dla ligi znajomych w [RNGdle](https://rngdle.com), działający jako **Cloudflare Worker** (TypeScript, bez frameworków) na darmowym planie.
*A Discord bot for a friends' league in RNGdle, running as a Cloudflare Worker on the free plan.*

---

## Polski

### Co robi bot
Wyniki ligi trafiają do **prywatnego** repozytorium GitHub (`config.json` + `data/league.json`) na dwa sposoby:

- **sam bot** co minutę pyta publiczne API rngdle.com (`/api/users/<nick>/rolls`, bez logowania) o ostatni roll graczy, którzy dziś jeszcze nie rollowali (najwyżej 5 zapytań na minutę, każdy gracz co ok. 2 minuty, w ostatnich minutach dnia co minutę), i zapisuje nowe rolle do `data/league.json` tak samo jak skrypt (świeży plik, scalenie, zapis tylko przy zmianie, zamknięcie sezonu); wyłączysz to zmienną `RNGDLE_SYNC = "off"`,
- **skrypt Tampermonkey** (nie jest częścią tego repo; zostaje jako zapas): kiedy ktoś otworzy ranking znajomych na rngdle.com, zapisuje rolle do tego samego pliku.

Na podstawie tych plików bot:

- odpowiada na komendy **`/tabela`**, **`/dzien`**, **`/sezon`**, **`/zasady`** (także dla zakończonych sezonów z archiwum) i **`/gimpson`**; odpowiedzi są **publiczne**, a tylko komunikaty błędów („Ups…”) i `/podglad` (test właściciela) widzi wyłącznie wpisujący,
- odpowiada losową linią z pliku `gimpson.txt`, gdy ktoś oznaczy bota (@Gimpson) na kanale ligi,
- rysuje **grafiki**: `/tabela`, `/dzien` i podsumowanie dnia jako obrazek wyglądający jak panel ze skryptu, `/wykres gracz` (jakość, miejsca, punkty dzień po dniu); szczegóły niżej w „Grafiki i wykresy”,
- ogłasza **nowe rolle**: kto, jaka rzadkość, punkty za jakość i miejsce, zmiana pozycji w tabeli (bez duplikatów),
- o **20:00** czasu polskiego pinguje graczy, którzy jeszcze nie zrolowali (a jeśli z dzisiaj nie ma danych, prosi o otwarcie TODAY, bez pingów),
- wysyła **podsumowanie dnia**, gdy wszyscy zrolowali; awaryjnie 15 minut przed resetem dnia, z listą graczy, którzy dostaną karę,
- ogłasza **zwycięzcę sezonu**.

Punktacja jest wiernym portem logiki ze skryptu (jakość rolla według EP, punkty za miejsce liczone względem całego rosteru, kara za brak rolla, tryb solo i drużynowy, insta win za Legendary). Zasady **nie są wpisane w kod**: bieżący sezon czyta je z `config.json`, zakończone sezony z własnego wpisu w archiwum.

### Przykładowe wiadomości
(wymyślone nicki). Tabele są w blokach ```` ```ansi ````, więc Discord pokazuje je w kolorach: plusy na zielono, minusy na czerwono, zera na szaro, drużyny w swoich kolorach. Linie mają najwyżej ~56 znaków, za długie nazwy są ucinane „…”.

`/tabela` (tryb drużynowy), tytuł `Sezon 4 · Lider: Rakiety 38/50`:
```
DRUŻYNY · do 50
     DRUŻYNA     SEZON DZIEŃ
1. ● Rakiety (3)   +38    +0
     Sowa, Jeż, Lis
2. ● Smoki (3)     +28   +12
     Wilk, Kret, Łoś
```
Pod spodem `SOLO` (miejsce, nick, punkty) i `DZIEŃ N`, a w stopce `Zrolowało 5/7 · 2026-11-04`.

`/dzien`:
```
DZIEŃ 3
   GRACZ       RZADKOŚĆ   JAK POZ DZIEŃ
#1 Zolty_Kot   Anomaly     +4  +5    +9
#2 KostkaLosu  Anomaly     +4  +4    +8
#6 Pan Kot     brak rolla  -1  -2    -3
 – MgłaPoranna czeka        ·   ·     ·
```

Nowy roll:
```
KostkaLosu · Anomaly · 40 000 EP
jakość +4 · miejsce #1 +5 · dniówka +9
tabela: 3. → 1. ▲2
```

> ⏰ Jeszcze bez rolla (2/9): @Zolty_Kot, **Rzutnik**
> Brak rolla do końca dnia = -3 pkt. *ostatnia aktualizacja danych: 2026-12-04 18:42*

> 📋 **Podsumowanie dnia 12** · ✅ wszyscy zrolowali (albo mają brak rolla), dzień kompletny.
> 🏆 **KONIEC SEZONU 5!** 🏆 KostkaLosu (52 pkt)

### Gimpson: `/gimpson` i oznaczenia
- Plik `gimpson.txt` (ścieżka: zmienna `GIMPSON_PATH`) leży w **repo danych**, nie w tym repo. Format: zwykły tekst UTF-8, **jedna linia = jedna wiadomość**, puste linie i linie zaczynające się od `#` są pomijane, linia max ~1900 znaków. Przykład:
  ```
  # teksty Gimpsona
  Pierwsza linia
  Druga linia
  ```
- Bez pliku: `/gimpson` i odpowiedź na oznaczenie mówią krótko „Gimpson dziś milczy (brak pliku z tekstami).”.
- Oznaczenia: cron co minutę pobiera nowe wiadomości kanału ligi (1 zapytanie, `after=<ostatnie id>`), odpowiada na te z oznaczeniem bota (nie botom, max 3 odpowiedzi na minutę, odpowiedź nikogo nie pinguje). Ostatnie id trafia do KV tylko przy zmianie: od razu po odpowiedzi, a bez odpowiedzi najwyżej co 10 minut.
- Uprawnienia bota na kanale ligi: **View Channel**, **Read Message History**, **Send Messages**. Uprzywilejowany **Message Content Intent nie jest potrzebny**: bot czyta tylko listę oznaczeń, a treść wiadomości, w których jest oznaczony, Discord i tak udostępnia.

### Grafiki i wykresy
- Obrazki rysuje darmowy [QuickChart](https://quickchart.io) (Chart.js v4): worker wysyła konfigurację wykresu (zapytanie POST), dostaje PNG i dołącza go do wiadomości jako załącznik. Do QuickChart trafiają tylko **nazwy po botDisplay** i punkty, nigdy oryginalne nicki, ID ani tokeny.
- Widok ligi (`/tabela`, `/dzien`, podsumowanie dnia) jest rysowany adnotacjami Chart.js na pustym wykresie (czysty JSON, bez funkcji), 640 px szerokości, gęstość 2×. Emoji w nazwach są na obrazku pomijane. Powiadomienie o pojedynczym rollu zostaje tekstowe.
- `/wykres gracz [nick] [typ: wszystko | jakość | miejsca | punkty] [sezon]`: nick z podpowiedzi (nazwy wyświetlane), bez nicku: wpisujący (wg `PLAYER_MAP`). Rzadkość widać po kolorze punktu i legendzie, dzień bez rolla to szary krzyżyk / szary słupek.
- `/wykres global [widok: punkty | miejsca | drużyny] [sezon]`: linie punktów narastająco, miejsca w tabeli po każdym dniu (oś odwrócona) albo punkty drużyn; nazwa na końcu linii, linia celu, gdy ktoś jest blisko celu.
- `/gracz [nick] [sezon] [zakres: sezon | all-time]`: karta statystyk (miejsce i punkty, udział w punktach drużyny, średnie miejsce dnia i dniówka na tle ligi, wygrane dni i podia, najlepszy i najgorszy dzień, serie na plusie, dni bez rolla, najwyższy roll, mediana EP, punkty z jakości i z miejsc) i mały wykres rozkładu rzadkości. Nie da się policzyć (brak w danych): godzin rolli, liczby prób w ciągu dnia, rankingu globalnego RNGdle.
- `/gracz zakres:all-time`: gracz ze wszystkich sezonów (archiwum + bieżący): sezony rozegrane i wygrane, podia sezonowe, miejsce i punkty w każdym sezonie (punkty osobno, bo zasady się zmieniały) z małym wykresem miejsc, pierwsze i ostatnie miejsca dnia, średnie miejsce dnia, dni bez rolla, najwyższy roll i mediana EP (bez dni `approx`), najdłuższa seria na plusie. Wygrana i podium = miejsce gracza (solo) albo drużyny (sezon drużynowy), tylko zakończone sezony. Sezony z samą tabelą końcową (`standings`) liczą się do statystyk sezonowych, nie dziennych (stopka mówi, z ilu sezonów są dane dzienne). `sezon` jest wtedy pomijany. Karta sezonowa ma u góry linię „All-time: X sezonów, Y wygranych”.
- Gdy QuickChart nie odpowie w 5 s, zwróci błąd (np. limit zapytań) albo liga jest za duża na obrazek (> 3000 px wysokości), bot wysyła dotychczasowy tekst ANSI z notką „_(wykres chwilowo niedostępny)_”.
- Opcjonalny sekret `QUICKCHART_KEY` (płatny plan QuickChart) zdejmuje limit zapytań; bez niego działa darmowy plan.
- Podgląd na fikcyjnych danych: `npm.cmd run preview-charts` (pliki w `.preview/`). Nowe komendy trzeba zarejestrować: `npm.cmd run register`.

### Import historii (stare sezony do archiwum)
- `npm.cmd run pobierz-historie -- --kanal liga --od RRRR-MM-DD --do RRRR-MM-DD --cel <folder poza repo>`: pobiera screeny i teksty z kanału (tylko odczyt).
- `npm.cmd run dopisz-archiwum -- --league <świeży league.json> --sezon <wpis sezonu.json> [--sezon …] --wynik <nowy plik>`: dopisuje zakończone sezony do `archive` (lokalnie, nic nie wysyła). Sprawdza numer sezonu (wolny, mniejszy niż bieżący), roster i zasady, ustawia sezony po kolei, resztę pliku zostawia bez zmian. Plik rób ze świeżej kopii tuż przed wgraniem, bo skrypt ligi też zapisuje ten plik.
- Wpis w archiwum może mieć dwa opcjonalne pola, które czyta tylko bot:
  - `days[].approx: true`: EP tego dnia są przybliżone (prawdziwe tylko rzadkość i kolejność). Punkty, miejsca i rzadkości liczą się normalnie, a najwyższy roll i mediana EP pomijają ten dzień (karta `/gracz` mówi o tym w stopce, tabela tekstowa pokazuje „≈”).
  - `note`: tekst pokazywany w `/zasady` dla tego sezonu (np. zmiana zasad w trakcie).
  - `standings`: sezon znany tylko z wyników (bez dni i EP), `"days": []`. Format: `{ "players": [{ "name": "…", "points": 40 }, …], "teams": [{ "name": "…", "points": 100 }, …] }`, w kolejności tabeli (pierwszy = zwycięzca). `teams` musi pasować nazwami do pola `teams` wpisu (z `members`). W sezonie drużynowym `players` może nie być, jeśli znane są tylko punkty drużyn. Równe punkty = to samo miejsce (1, 2, 3, 3, 5). `/tabela sezon:N` pokazuje wtedy tabelę końcową; `/dzien`, `/wykres` i `/gracz sezon:N` odpowiadają, że z tego sezonu jest tylko wynik.
  - Edytor danych ⚙ w skrypcie ligi usuwa te pola przy zapisie, a zwykła synchronizacja je zostawia.
- Sezon dopisany ręcznie, starszy niż ten, który bot widział jako bieżący, **nie** jest ogłaszany na kanale.

### Opcjonalne pola w `config.json`
- `teams[].color`: kolor drużyny w tabelach, np. `"#4dabf7"`. Jest mapowany na najbliższy z 8 kolorów ANSI Discorda. Bez tego pola bot używa palety skryptu w kolejności drużyn.
- `botDisplay`: nazwy pokazywane **tylko w wiadomościach bota** (dane, punkty i pingi się nie zmieniają):
  ```json
  "botDisplay": {
    "names": { "nazwa w danych": "nazwa w wiadomościach" },
    "blockedWords": ["fragment"]
  }
  ```
  - `names`: dokładna nazwa gracza albo drużyny (bez rozróżniania wielkości liter) → nazwa do pokazania.
  - `blockedWords`: fragmenty; jeśli nazwa zawiera fragment (bez wielkości liter, cyfry i znaki zamiast liter też się liczą, np. `0`→`o`, `1`→`i`, `3`→`e`), bot pokazuje `Gracz N` / `Drużyna N` (N = kolejność w `config.json`). Wpis w `names` ma pierwszeństwo.
  - Brak pola = bez zmian. Zły format = jedno ostrzeżenie w logach (bez treści) i brak zamian. `/podglad` pokazuje, ile nazw zamieniono.
- `rngdleNames`: nazwa konta na rngdle.com, gdy różni się od nicku w rosterze, np. `"rngdleNames": { "PanKot": "pan_kot" }` (nick z rosteru → nazwa z adresu `rngdle.com/u/<nazwa>`). Bez wpisu bot pyta o nick z rosteru. Nick, którego rngdle nie zna, jest pomijany do końca dnia, a w logach pojawia się jedno ostrzeżenie z liczbą takich nicków (bez nazw).

### Architektura
- **Worker** obsługuje komendy jako *HTTP interactions*: weryfikuje podpis Ed25519 (Web Crypto), od razu odpowiada „myśli…”, a potem pobiera dane z GitHuba i podmienia odpowiedź.
- **Jeden Cron Trigger co minutę** (`* * * * *`). Kod sam liczy czas w strefie Europe/Warsaw (ze zmianą czasu) i dzień gry RNGdle (reset o północy UTC) i decyduje, co jest do zrobienia.
- **Workers KV** przechowuje stan: hash danych, ogłoszone rolle, znaczniki „przypomnienie/podsumowanie wysłane”, przypisanie dni ligi do dni gry.
- **Prywatne repo z danymi** jest czytane przez GitHub API fine-grained tokenem. Do repo bot zapisuje tylko `data/league.json`, i tylko gdy znajdzie nowy roll (wymaga *Contents: Read and write*; z tokenem tylko do odczytu wszystko poza tym zapisem działa jak dawniej).

Kod: `src/poll.ts` + `src/rngdle.ts` + `src/leaguewrite.ts` (rolle z rngdle.com i zapis jak w skrypcie), `src/scoring.ts` (punktacja), `src/gameday.ts` (czas), `src/format.ts` (komendy), `src/notify.ts` (powiadomienia), `src/scheduler.ts` (cron), `src/state.ts` (KV), `src/interactions.ts` + `src/discord.ts` (Discord), `src/github.ts`.

### Limity darmowego planu i jak je respektujemy
| Limit | Jak |
|---|---|
| **1000 zapisów KV / dobę** | Klucz `state` zapisywany **tylko gdy jego treść się zmieniła**; klucz `poll` (rolle z rngdle.com) raz na dzień gry + raz na każdy znaleziony roll. Typowa doba: ~1 zapis na aktualizację danych + kilka znaczników (test symulujący dobę: 32 zmiany danych → 34 zapisy). |
| **100 000 odczytów KV / dobę** | 1 odczyt na uruchomienie crona (1440/dobę) + 1 na komendę. |
| **10 ms CPU / wywołanie** | Bez bibliotek; na danych 115 KiB (10 sezonów w archiwum) parsowanie + punktacja + wiadomości to ok. 0,5 ms. |
| **50 subrequestów / wywołanie** | Typowy przebieg crona: zapytania warunkowe do GitHuba (`If-None-Match` → 304, nie zużywają limitu GitHuba) + najwyżej 5 małych zapytań do rngdle.com (żadnych, gdy wszyscy już rollowali). Ze znalezionym rollem: + odczyt i zapis `league.json`. Maksymalnie ok. 20. |
| **Duplikaty** | Najpierw wysyłka, potem zapis stanu; każda wiadomość ma `nonce` z `enforce_nonce`, więc Discord odrzuca powtórkę. |

### Wdrożenie krok po kroku
Wymagania: Node.js 18+, konto Cloudflare (darmowe), aplikacja Discord, prywatne repo z `config.json` i `data/league.json`. Polecenia dla PowerShell, w folderze projektu.

**1. Instalacja i logowanie**
```powershell
npm install
```
```powershell
npx wrangler login
```

**2. Aplikacja Discord** ([Developer Portal](https://discord.com/developers/applications))
- *General Information*: skopiuj **Application ID** i **Public Key**.
- *Bot*: **Reset Token** → skopiuj token bota.
- *OAuth2 → URL Generator*: zakresy **`bot`** i **`applications.commands`**, uprawnienia **View Channel**, **Send Messages**, **Embed Links** → otwórz link i dodaj bota na serwer. (Jeśli bot był dodany bez `applications.commands`, dodaj go jeszcze raz tym linkiem.)
- W Discordzie: *Ustawienia → Zaawansowane → Tryb dewelopera*. Potem PPM na kanał → **Kopiuj ID kanału**, PPM na serwer → **Kopiuj ID serwera**, PPM na gracza → **Kopiuj ID użytkownika**.

**3. Token GitHub**
GitHub → *Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token*:
*Repository access*: **Only select repositories** → repo z danymi; *Permissions → Contents*: **Read and write** (bot zapisuje nowe rolle z rngdle.com do `data/league.json`; z **Read-only** działa wszystko poza tym zapisem). Nic więcej.

**4. KV**
```powershell
npx wrangler kv namespace create STATE
```
Skopiuj zwrócone `id` do `wrangler.toml` w miejsce `REPLACE_WITH_KV_NAMESPACE_ID`.

**5. Sekrety** (każde polecenie zapyta o wartość; wpisujesz ją tylko w terminalu)
```powershell
npx wrangler secret put DISCORD_TOKEN
```
```powershell
npx wrangler secret put DISCORD_PUBLIC_KEY
```
```powershell
npx wrangler secret put DISCORD_APPLICATION_ID
```
```powershell
npx wrangler secret put DISCORD_CHANNEL_ID
```
```powershell
npx wrangler secret put GITHUB_TOKEN
```
```powershell
npx wrangler secret put GITHUB_REPO
```
```powershell
npx wrangler secret put PLAYER_MAP
```
- `GITHUB_REPO`: `twoj-login/twoje-repo-z-danymi`
- `PLAYER_MAP`: JSON w **jednej linii**, nick z rngdle → ID użytkownika Discord (ID jako tekst w cudzysłowie). Wielkość liter, `_` i spacje w nicku nie mają znaczenia, tak jak w skrypcie:
  ```json
  {"KostkaLosu":"123456789012345678","Zolty_Kot":"234567890123456789","Pan Kot":"345678901234567890"}
  ```
  Gracz spoza mapy jest w przypomnieniu wymieniony z nicku, bez pinga. Zamiast sekretu mapę można trzymać w KV pod kluczem `players` (ten sam format).
- Pojedynczego gracza można dopisać bez wklejania całego `PLAYER_MAP`: klucz KV `players` w tym samym formacie uzupełnia sekret (i ma pierwszeństwo): `npx wrangler kv key put players --binding STATE --remote --path gracze.json`. Plik zastępuje poprzednią zawartość klucza.
- `DISCORD_APPLICATION_ID` Worker bierze z samej interakcji; sekret nie przeszkadza, ale do rejestracji komend (krok 8) i tak trzeba go podać lokalnie, bo sekretów Cloudflare nie da się odczytać.

Jeśli wrangler zapyta, czy utworzyć Worker `rngdle-league-bot`, odpowiedz tak.

**6. Wdrożenie**
```powershell
npx wrangler deploy
```
Na końcu wrangler wypisze adres, np. `https://rngdle-league-bot.<twoja-subdomena>.workers.dev`.

**7. Interactions Endpoint URL**
Developer Portal → *General Information* → **Interactions Endpoint URL** = adres z kroku 6 → *Save Changes*. Discord wyśle PING; zapis się uda tylko, jeśli podpis jest poprawnie weryfikowany (czyli `DISCORD_PUBLIC_KEY` jest dobry).

**8. Rejestracja komend na serwerze** (natychmiast, tylko na tym serwerze)
```powershell
$env:DISCORD_APPLICATION_ID = "ID aplikacji"; $env:DISCORD_TOKEN = "token bota"; $env:DISCORD_GUILD_ID = "ID serwera"
```
```powershell
npm run register
```
Potem zamknij terminal (token znika z sesji). Bez `DISCORD_GUILD_ID` komendy rejestrują się globalnie (mogą pojawić się z opóźnieniem). Zamiast zmiennych można użyć pliku `.dev.vars` (wzór: `.dev.vars.example`, plik jest w `.gitignore`).

**Ustawienia** (`wrangler.toml` → `[vars]`): `GITHUB_BRANCH`, `CONFIG_PATH`, `DATA_PATH`, `DAY_RESET_UTC` (reset dnia RNGdle w UTC, domyślnie `00:00`), `REMINDER_TIME` (czas polski, domyślnie `20:00`), `SUMMARY_FALLBACK_MINUTES` (awaryjne podsumowanie przed resetem, domyślnie `15`).

### Lista kontrolna pierwszego dnia
1. **PING**: zapis *Interactions Endpoint URL* w kroku 7 się udał.
2. **Komendy**: `/tabela`, `/dzien`, `/zasady` działają i zgadzają się ze stroną ligi.
3. **Logi crona**: `npx wrangler tail` pokazuje co minutę wywołanie *scheduled*. Pierwsze uruchomienie zapisuje stan i **niczego nie wysyła** (log `cron {"fetched":true,"changed":true,"sent":[],"wrote":true}`), kolejne bez zmian danych nie logują nic. Błąd konfiguracji wygląda tak: `Konfiguracja: Brak konfiguracji: nie ustawiono GITHUB_REPO…`.
4. **Stan w KV**: `npx wrangler kv key get state --binding STATE --remote` zwraca JSON z `hash` i `gamedays`.
5. **Pierwszy roll**: wiadomość „🎲 Nowy roll” pojawia się zwykle 1–3 minuty po rollu (bot sam pyta rngdle.com), a po zapisie przez skrypt w ciągu ok. minuty.
6. **20:00**: przypomnienie z pingami (albo „Brak danych z dzisiaj…”).
7. **Podsumowanie**: gdy wszyscy zrolują, albo 15 min przed resetem (zimą 0:45, latem 1:45).
8. **Zużycie**: Cloudflare Dashboard → *Workers & Pages* → bot → *Metrics* (CPU) i *Storage & Databases → KV* (liczba zapisów).

### Testy
```powershell
npm test
```
`test/fixtures/golden.json` to wyniki wygenerowane **oryginalnym skryptem** na wymyślonych danych (`npm run golden`, wymaga lokalnej, nieupublicznionej kopii skryptu). Lokalnie, jeśli skrypt jest w `rngdle-liga/`, dodatkowo 2000 losowych lig jest porównywanych bezpośrednio ze skryptem. Jeśli `wrangler dev` zgłasza brak `workerd`, uruchom `npm install-scripts approve workerd esbuild` (npm 11+ blokuje skrypty instalacyjne).

---

## English

### What it does
League results reach a **private** GitHub repository (`config.json` + `data/league.json`) in two ways:

- **the bot itself** asks rngdle.com's public API (`/api/users/<nick>/rolls`, no login) every minute for the latest roll of the players who haven't rolled yet today (at most 5 requests a minute, each player about every 2 minutes, every minute near the reset) and saves new rolls to `data/league.json` the way the userscript does (fresh file, merge, write only on change, season rollover); turn it off with `RNGDLE_SYNC = "off"`,
- **a Tampermonkey userscript** (not part of this repo, kept as a backup): whenever somebody opens the friends leaderboard on rngdle.com, it saves the rolls to the same file.

From those files the bot:

- answers **`/tabela`** (standings), **`/dzien`** (day results), **`/sezon`** (season overview), **`/zasady`** (scoring rules), also for finished seasons, and **`/gimpson`**; replies are **public**, only errors and the owner's `/podglad` test are ephemeral,
- replies with a random line from `gimpson.txt` (data repo, one line per message, `#` = comment) when somebody mentions the bot; needs View Channel, Read Message History and Send Messages, but **not** the privileged Message Content intent,
- draws **images** with the free QuickChart service (PNG attached to the message): `/tabela`, `/dzien` and the day summary look like the userscript panel, `/wykres gracz` charts one player, `/wykres global` the whole league, `/gracz` shows a stats card with a rarity chart; only display names (after botDisplay) are sent; when QuickChart fails the usual ANSI text is sent with a short note; optional secret `QUICKCHART_KEY` lifts QuickChart's rate limit,
- announces **new rolls**: who, which rarity, quality and placement points, change of position in the table (no duplicates),
- at **20:00 Polish time** pings players who haven't rolled yet (or, if there is no data for today at all, asks somebody to open TODAY, without pings),
- posts the **day summary** as soon as everybody has rolled; as a fallback 15 minutes before the daily reset, listing who will get the no-roll penalty,
- announces the **season winner**.

Scoring is a faithful port of the userscript's logic (roll quality by EP tier, placement points relative to the whole roster, no-roll penalty, solo and team mode, Legendary insta win). **No rule is hard-coded**: the current season reads them from `config.json`, finished seasons from their own archive entry.

Example messages are shown in the Polish section above (the bot speaks Polish). Tables are sent in ```` ```ansi ```` blocks (colored on Discord, max ~56 characters per line).

### History import (old seasons into the archive)
- `npm run pobierz-historie -- --kanal liga --od YYYY-MM-DD --do YYYY-MM-DD --cel <folder outside the repo>`: downloads screenshots and texts from the channel (read-only).
- `npm run dopisz-archiwum -- --league <fresh league.json> --sezon <season entry.json> [--sezon …] --wynik <new file>`: adds finished seasons to `archive` (local only), with checks, in season order, everything else untouched. Build it from a fresh copy right before uploading: the userscript writes the same file.
- Optional bot-only fields of an archive entry: `days[].approx: true` (placeholder EP: scored normally, left out of the highest roll and the EP median), `note` (shown in `/zasady`) and `standings` (a results-only season with `"days": []`: `{ "players": [{ "name", "points" }], "teams": [{ "name", "points" }] }` in table order; team names match the entry's `teams`; equal points share a place; `/tabela` shows the final table, `/dzien` and `/wykres` say there are no days). The userscript's ⚙ data editor drops them when saving; normal sync keeps them.
- `/gracz zakres:all-time`: one player across all seasons (seasons played/won, podiums, place and points per season with a small chart, day firsts/lasts, average day place, missed days, EP records without `approx` days, best plus streak). Results-only seasons count for season numbers, not day numbers.
- A season added by hand that is older than the one the bot saw running is **not** announced.

### Optional `config.json` fields
- `teams[].color`: team color, e.g. `"#4dabf7"`, mapped to the closest of Discord's 8 ANSI colors (default: the userscript palette in team order).
- `botDisplay`: display names used **only in the bot's messages** (data, points and pings are unchanged):
  `{"names": {"name in data": "name to show"}, "blockedWords": ["fragment"]}`.
  `names` matches the exact player/team name, case-insensitive. `blockedWords` matches fragments (case-insensitive, with digit/symbol look-alikes such as `0`→`o`, `1`→`i`, `3`→`e`); a match is shown as `Gracz N` / `Drużyna N` (N = order in `config.json`) unless it has a `names` entry. Missing field = no change; invalid format = one log warning (without content) and no replacements.
- `rngdleNames`: the rngdle.com account name when it differs from the roster nick, e.g. `"rngdleNames": { "PanKot": "pan_kot" }` (as in `rngdle.com/u/<name>`). A nick rngdle doesn't know is skipped for the rest of the day, with one log warning giving only the count.

### Architecture
- The **Worker** handles slash commands as *HTTP interactions*: it verifies the Ed25519 signature with Web Crypto, replies "thinking…" right away, then fetches the data from GitHub and edits the reply.
- **One Cron Trigger every minute** (`* * * * *`). The code computes Europe/Warsaw wall-clock time (DST included) and the RNGdle game day (reset at midnight UTC) and decides what is due.
- **Workers KV** keeps the state: data hash, announced rolls, "reminder/summary sent" markers, mapping of league days to game days.
- The **private data repo** is read through the GitHub API with a fine-grained token. The bot writes only `data/league.json`, and only when it found a new roll (needs *Contents: Read and write*; with a read-only token everything except that write works as before).

### Free plan limits and how they are respected
| Limit | How |
|---|---|
| **1,000 KV writes / day** | The `poll` key (rngdle.com rolls): once per game day + once per roll found. The `state` key, written **only when its content changed**: ~1 write per data update + a few daily markers (a simulated day: 32 data updates → 34 writes). |
| **100,000 KV reads / day** | 1 read per cron run (1,440/day) + 1 per command. |
| **10 ms CPU / invocation** | No libraries; 115 KiB of data (10 archived seasons) takes ~0.5 ms to parse, score and format. |
| **50 subrequests / invocation** | A typical cron run: conditional GitHub requests (`If-None-Match` → 304, not counted against GitHub's rate limit) + at most 5 small rngdle.com requests (none once everybody rolled); with a new roll + reading and writing `league.json`. At most ~20. |
| **Duplicates** | Messages are sent before the state is saved, and every message carries a `nonce` with `enforce_nonce`, so Discord drops a repeat. |

### Deployment
Requirements: Node.js 18+, a (free) Cloudflare account, a Discord application, a private repo with `config.json` and `data/league.json`.

1. `npm install`, `npx wrangler login`.
2. **Discord application** ([Developer Portal](https://discord.com/developers/applications)): copy the **Application ID** and **Public Key**; *Bot* → **Reset Token**; *OAuth2 → URL Generator*: scopes **`bot`** + **`applications.commands`**, permissions **View Channel**, **Send Messages**, **Embed Links**, and invite the bot. Enable Developer Mode in Discord to copy channel, server and user IDs.
3. **GitHub token**: fine-grained, *Only select repositories* → the data repo, *Contents: Read and write* (for the rngdle.com roll sync; *Read-only* works for everything else).
4. **KV**: `npx wrangler kv namespace create STATE` and paste the `id` into `wrangler.toml`.
5. **Secrets** (`npx wrangler secret put NAME`, the value is typed at the prompt): `DISCORD_TOKEN`, `DISCORD_PUBLIC_KEY`, `DISCORD_APPLICATION_ID`, `DISCORD_CHANNEL_ID`, `GITHUB_TOKEN`, `GITHUB_REPO` (`your-login/your-data-repo`), `PLAYER_MAP`, a one-line JSON object mapping the rngdle nick to the Discord user ID (as a string):
   `{"KostkaLosu":"123456789012345678","Zolty_Kot":"234567890123456789"}`
   (nick matching ignores case, `_` and spaces; it can also live in KV under the key `players`).
6. `npx wrangler deploy`, which prints the Worker URL.
7. Developer Portal → *General Information* → **Interactions Endpoint URL** = the Worker URL → *Save* (Discord sends a PING; saving only succeeds when the signature check works).
8. Register the commands in your server: set `DISCORD_APPLICATION_ID`, `DISCORD_TOKEN`, `DISCORD_GUILD_ID` as environment variables (or in `.dev.vars`, which is git-ignored) and run `npm run register`. Without `DISCORD_GUILD_ID` they are registered globally.

Settings live in `wrangler.toml` → `[vars]`: `DAY_RESET_UTC` (default `00:00`), `REMINDER_TIME` (Polish time, default `20:00`), `SUMMARY_FALLBACK_MINUTES` (default `15`), `GITHUB_BRANCH`, `CONFIG_PATH`, `DATA_PATH`.

### First-day checklist
1. Saving the *Interactions Endpoint URL* succeeded (PING works).
2. `/tabela`, `/dzien`, `/zasady` answer and match the league website.
3. `npx wrangler tail` shows a *scheduled* run every minute; the first run stores the state and sends nothing.
4. `npx wrangler kv key get state --binding STATE --remote` returns the state JSON.
5. A "🎲 Nowy roll" message appears usually 1–3 minutes after the roll (the bot asks rngdle.com itself), or about a minute after the userscript saves new results.
6. The 20:00 reminder and the day summary arrive.
7. Cloudflare dashboard: CPU time and KV write count stay low.

### Tests
`npm test`. `test/fixtures/golden.json` was generated by running the **original userscript** on fictional data; locally (when the private userscript is present) 2,000 random leagues are also compared against it directly.

---

All nicknames in this repository are fictional.
