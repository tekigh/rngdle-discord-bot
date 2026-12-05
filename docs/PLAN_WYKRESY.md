# Plan: wykresy i obrazki (etap C)

Stan: plan zaktualizowany wg decyzji z 2026-12-05. Kolejność: `/wykres gracz` (wdrożone) → grafika widoku ligi w `/tabela`, `/dzien` i podsumowaniu (wdrożone) → `/wykres global` (wdrożone) → `/gracz` (wdrożone).

## 1. Jak powstaje obrazek
1. Worker liczy dane (czyste funkcje, bez I/O) i buduje konfigurację **Chart.js v4**.
2. `POST https://quickchart.io/chart` z `{version: "4", chart, width, height, devicePixelRatio: 2, backgroundColor, format: "png"}`. Odpowiedź to **bajty PNG**.
3. PNG trafia do Discorda jako **załącznik** (multipart: `payload_json` + `files[0]`), a embed pokazuje go przez `image.url = "attachment://wykres.png"`. Nie ma linków, które wygasają (krótkie linki QuickChart bez klucza wygasają po 3 dniach), ani limitu długości URL.
4. Limit czasu dla QuickChart: **5 s** (`AbortSignal.timeout`). Jeśli QuickChart nie odpowie, odpowie błędem albo zwróci nie-PNG, bot wysyła **tekst ANSI jak dotąd** i krótką notkę „_(wykres chwilowo niedostępny)_”. To nie jest błąd i nie ma „Ups…”.

### Limity darmowego QuickChart („Community”, wg quickchart.io, odczyt 2026-12-05)
| Co | Limit | Nasze użycie |
|---|---|---|
| Zapytania | „Rate limit enforced”, bez podanej liczby; współdzielone serwery, zmienne opóźnienie, brak SLA | ~kilka obrazków dziennie z crona + komendy na żądanie; przy odmowie (429) tekst zastępczy |
| Konfiguracja wykresu | 200 000 znaków; `data.labels` max 250 | sezon ma < 100 dni; konfiguracja ~5–20 KB |
| Rozmiar | szerokość i wysokość max 3000 px (przed `devicePixelRatio`), DPR max 2 | 800–900 × 450–1000 px, DPR 2 |
| Znak wodny | brak | – |
| Wtyczki | `chartjs-plugin-datalabels` i `annotation` wbudowane (v4) | etykiety wartości, linia celu |
| Ograniczenia | darmowy plan nie obsługuje wszystkich właściwości obiektu Chart; funkcje JS tylko w konfiguracji wysłanej jako tekst | konfiguracja jako czysty JSON, bez funkcji |
| Prywatność | konfiguracja (nazwy **po botDisplay** i punkty) trafia do zewnętrznej usługi | akceptowane decyzją; nie wysyłamy oryginalnych nicków, ID ani tokenów |

Opcjonalnie: sekret `QUICKCHART_KEY` (płatny plan), który zdejmuje limit zapytań. Bez niego wszystko działa.

### Limity Discorda i Workers
| Limit | Wartość | Jak się mieścimy |
|---|---|---|
| Pierwsza odpowiedź | 3 s | typ 5 (deferred), praca w `waitUntil`, jak dotąd |
| Autouzupełnianie | odpowiedź w 3 s, max 25 podpowiedzi | config z cache izolatu z ETag (GitHub 304) |
| Załącznik | ≤ 10 MiB na plik | PNG ~100–400 KB; test sprawdza limit |
| Embedy | ≤ 10 na wiadomość, ≤ 6000 znaków łącznie | 1–2 embedy + `fitEmbeds` dla tekstu |
| CPU | 10 ms | dane ~1 ms; PNG tylko przekazywany dalej, bez dekodowania |
| Zapytania | 50 / wywołanie | komenda: 2 GitHub + 1 QuickChart + 1 Discord (+1 KV odczyt) |
| KV | ~1000 zapisów / dzień | **zero** nowych zapisów |

## 2. Dane, które faktycznie są
- `config.json`: `roster`, `teams[] {name, members, color?}`, `mode`, `winPoints`, `teamWinPoints`, `quality`, `placement`, `notRolled`, opcjonalnie `tiers`, `botDisplay`.
- `data/league.json`: `season`, `days[] {date, rolls {gracz: EP}, skipped[]}`, `colors {gracz: kolor nicku ze strony}`, `prevDay`, `archive[]` (zakończone sezony z własnymi zasadami, rosterem, drużynami i dniami).
- Z tego bot liczy (tak jak skrypt): rzadkość z EP (progi 13 poziomów), punkty za jakość, miejsce dnia, punkty za miejsce, dniówkę, sumy sezonu, miejsce w tabeli po każdym dniu, wygraną (cel / Legendary).

**Czego się nie da policzyć** (brak w danych): godziny rolla, liczby prób czy rerolli w ciągu dnia (zapisany jest jeden wynik na dzień), danych sprzed dołączenia gracza do rosteru, rankingu globalnego RNGdle, kto oznaczył „brak rolla” i kiedy, dni, w których nikt nie otworzył strony (takiego dnia nie ma w danych).

## 3. Styl
- Tło `#1e1f22` (jak panel ligi), siatka `#2b2d31`, tekst `#dbdee1`, czcionka sans-serif 14–16 px (czytelna na telefonie), tytuł: `Sezon N · …`.
- Kolory drużyn: `teams[].color`, a bez niego paleta skryptu. Kolory graczy: `league.colors[gracz]`, a bez niego paleta 10 kolorów w kolejności rosteru. Punkty: plus zielony, minus czerwony.
- **Wszystkie etykiety przez botDisplay** (te same zamiany co w tekście). Test sprawdza, że JSON wykresu nie zawiera żadnej nazwy spoza wersji wyświetlanej.

## 4. Komendy
### `/wykres gracz [nick] [typ] [sezon]`
- `nick`: autouzupełnianie z rosteru po **nazwach wyświetlanych**. Wartość podpowiedzi to numer w rosterze, nie nick. Bez nicku: osoba wpisująca (odwrotnie z PLAYER_MAP); jeśli jej tam nie ma, efemeryczna prośba o podanie nicku. Wpisany ręcznie tekst też jest dopasowywany.
- `typ`: `jakosc` | `miejsca` | `punkty` | `wszystko` (domyślnie).
  - jakość: słupki punktów za jakość dzień po dniu w kolorze rzadkości, nazwa rzadkości w etykiecie nad słupkiem;
  - miejsca: miejsce dnia (linia, oś odwrócona, 1 na górze);
  - punkty: suma sezonu narastająco.
- **„wszystko” = jeden obrazek z 3 panelami jeden pod drugim** (osie ułożone w stos, wspólna oś dni). Wybrałem to, bo na telefonie jeden wysoki obrazek czyta się lepiej niż 3 osobne embedy. Do tego wystarczy 1 zapytanie do QuickChart i 1 limit czasu zamiast 3.
### `/wykres global [widok] [sezon]`
- `punkty`: linie punktów narastająco wszystkich graczy;
- `miejsca`: „bump chart”, czyli miejsce w tabeli po każdym dniu (oś odwrócona);
- `druzyny`: punkty drużyn narastająco w kolorach drużyn plus przerywana linia celu `teamWinPoints`.
- Przy > 10 graczach legenda pod wykresem, a obrazek wyższy.
### `/gracz [nick] [sezon]`: karta statystyk
Embed z polami i mały wykres (rozkład rzadkości, słupki):
- miejsce w tabeli i punkty (z celem), w trybie drużyn: drużyna i udział w jej punktach;
- średnie miejsce dnia, liczba wygranych dni (#1), podia (#1–3);
- najlepszy i najgorszy dzień (dniówka, numer dnia, rzadkość);
- najdłuższa seria dni na plusie i obecna seria;
- dni bez rolla;
- najwyższy roll (EP i rzadkość), mediana EP;
- punkty z jakości vs z miejsc;
- porównanie do średniej ligi: średnia dniówka gracza vs średnia wszystkich, średnie miejsce vs średnia.
### `sezon:<numer>`
W `/wykres` i `/gracz`: archiwum liczone jego własnymi zasadami, jak w `/tabela`.

## 5. `/tabela`, `/dzien` i podsumowanie dnia jako grafika (zmiana decyzji 2026-12-06, wdrożone)
- Zamiast słupków: **grafika wyglądająca jak panel ze skryptu** (nagłówek SEZON N · lider, DRUŻYNY ze składem i kolorami, SOLO, DZIEŃ N z pigułkami Jakość / Pozycja / Dniówka, kolorowe nicki, stopka Zrolowało x/y). Na grafice dodatkowo nazwa rzadkości przy nicku (PNG nie ma tooltipów). Sekcje jedna pod drugą (640 px, czytelne na telefonie).
- Wariant A (sprawdzony): własny plugin rysujący na canvasie **nie działa** – QuickChart wykonuje funkcje z konfiguracji w piaskownicy bez dostępu do canvasa (`fillText`/`getContext` niedostępne). Działa obejście w czystym JSON: pusty wykres z osiami 1:1 w pikselach, tabela narysowana pluginem adnotacji (label = tekst, box = pigułka/linia, point = kropka). QuickChart nie mierzy tekstu, więc szerokości są szacowane w workerze (tabela szerokości znaków skalibrowana na renderze) i długie nazwy skracane z „…”.
- Czcionki: polskie znaki OK; emoji renderują się jako kontury, więc na grafice są pomijane (w tekście ANSI zostają).
- Rozmiar: 14 graczy / 7 drużyn ≈ 640×1526 px ×2, ~380 KB, konfiguracja ~57 KB, ~0,2 ms CPU. Limit QuickChart 3000 px wysokości (~30 graczy w trybie drużyn); powyżej – tekst ANSI.
- Podsumowanie dnia: dotychczasowa treść + zwięzłe linie (lider, top 3 dnia, zmiany w tabeli ▲/▼) + grafika. Log: rodzaj, czas, rozmiar (bez nazw). `/podglad typ:podsumowanie` pokazuje grafikę efemerycznie.
- Zapas: tekst ANSI z notką, gdy QuickChart nie działa lub Discord odrzuci plik. Powiadomienie o pojedynczym rollu zostaje tekstowe.
- Wariant B (GitHub Actions w repo danych renderuje HTML→PNG) niepotrzebny.

## 6. Widoczność i błędy
Nowe komendy są publiczne (typ 5 bez flagi). Błędy („Ups…”) są efemeryczne. Brak wykresu to nie błąd, tylko tekst zastępczy.

## 7. Testy
- Czyste funkcje statystyk i serii: golden na fikcyjnej lidze (solo i drużyny, archiwum).
- Konfiguracja wykresu: snapshot; brak nazw spoza botDisplay; brak funkcji JS; `labels` ≤ 250.
- Tekst zastępczy: QuickChart z timeoutem, 500 i nie-PNG.
- Multipart: `payload_json`, `attachment://`, rozmiar pliku ≤ 10 MiB, liczba embedów ≤ 10.
- Autouzupełnianie: nazwy wyświetlane, max 25, wartość = numer w rosterze; domyślny gracz z PLAYER_MAP.
- Widoczność: test z `commands.json` obejmie nowe komendy automatycznie.
- Brak zapisów do KV i brak pingów.

## 8. Szacunek
| Krok | Czas |
|---|---|
| QuickChart + multipart + zapas tekstowy, `/wykres gracz` | 3–4 h |
| `/wykres global` | 1–2 h |
| `/gracz` (statystyki + mały wykres) | 2–3 h |
| Obrazek w `/tabela` i podsumowaniu | 2 h |
| **Razem** | **8–11 h** |
