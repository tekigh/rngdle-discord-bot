# Plan: komenda `/wykres` (tylko plan, bez implementacji)

## Cel
Publiczna komenda `/wykres`, która pokazuje przebieg sezonu jako obrazek w embedzie, np. punkty graczy (albo drużyn) po każdym dniu. Obrazek generuje **QuickChart** (quickchart.io), a bot podaje tylko adres URL w `embed.image.url`. Bot nie rysuje niczego sam, więc nie zużywa na to CPU.

## Proponowane opcje
| Opcja | Typ | Opis |
|---|---|---|
| `typ` | wybór | `punkty` (domyślny, suma punktów po każdym dniu), `miejsca` (miejsce w tabeli po każdym dniu), `dzien` (słupki dziennych punktów dla jednego dnia) |
| `sezon` | liczba | sezon z archiwum (domyślnie bieżący) |
| `widok` | wybór | `gracze` / `druzyny` (domyślnie zgodnie z `mode` sezonu) |
| `numer` | liczba | dzień, tylko dla `typ:dzien` |

## Dane
- Źródło: to samo co w `/tabela`: `config.json` i `data/league.json` z repo danych, wczytywane przez `loadSnapshot`, czyli 2 zapytania GitHub.
- Liczenie: `computeSeason` daje już `perDay` (punkty każdego gracza w każdym dniu) i `perDayTeam`. Krzywe to sumy narastające. Miejsca liczy `standings()` na przyciętym modelu dla każdego dnia. Potrzebna będzie mała funkcja `standingsAfterDay(model, d)`, która dodaje tylko sumy, bez ponownego liczenia sezonu.
- Nazwy przechodzą przez `applyDisplay`, czyli `botDisplay` działa także na etykietach wykresu.
- Kolory: drużyny z `teams[].color` albo z palety skryptu (to samo co `teamColor`); gracze z palety 8–10 kolorów.

## Format zapytania do QuickChart
- **Krótki URL GET**, czyli `https://quickchart.io/chart?c=<JSON>&w=800&h=450&bkg=%23313338&v=4`. Wystarczy, jeśli konfiguracja jest mała.
- **Bezpieczniej: POST `https://quickchart.io/chart/create`** z JSON-em `{chart, width, height, backgroundColor}`. Odpowiedź zawiera krótki `url`, który trafia do embeda. To 1 dodatkowe zapytanie, ale omija limit długości adresu.
- Konfiguracja Chart.js: `type: 'line'` (dla `miejsca` odwrócona oś Y, `reverse: true`), oś X `D1…Dn`, legenda na dole, ciemne tło pasujące do Discorda, `pointRadius: 0`, gdy dni jest > 20.

## Limity i jak je zmieścić
| Limit | Wartość | Jak się zmieścimy |
|---|---|---|
| Discord: 3 s na pierwszą odpowiedź | 3 s | typ 5 (deferred), praca w `waitUntil`, jak w innych komendach |
| Discord: adres obrazka | ~2048 znaków w praktyce | POST `/chart/create`, w embedzie tylko krótki URL |
| Workers: CPU | 10 ms | liczenie sezonu już dziś mieści się w budżecie (test wydajności); JSON wykresu to kilka KB |
| Workers: zapytania | 50 / wywołanie | 2 × GitHub + 1 × QuickChart + 1 × edycja Discorda = 4 |
| KV | ~1000 zapisów / dzień | **zero zapisów**: wykres liczony na żądanie |
| QuickChart (darmowy, publiczny) | limit zapytań na IP, brak SLA | przy błędzie: efemeryczne „Ups…” z tabelą tekstową jako zapasem |
| Czytelność | ~10 linii na wykresie | > 10 graczy: top 8 + „reszta” albo podział na drużyny |

## Ryzyka
1. **Prywatność:** dane (nazwy w wersji po `botDisplay` i punkty) trafiają do zewnętrznej usługi i do publicznego URL-a obrazka. Discord i tak kopiuje obrazek przez własne proxy, ale adres QuickChart z danymi pozostaje publiczny. Do decyzji: akceptujemy to albo stawiamy własną instancję QuickChart (obraz Docker, czyli osobny serwer) lub generujemy SVG w Workerze. SVG Discord w embedzie nie wyświetla, więc to raczej odpada.
2. **Dostępność:** publiczny QuickChart może mieć przestoje albo limity. Zapas to czytelny komunikat i link do `/tabela`.
3. **Cache obrazka:** Discord cache'uje obrazy, więc ten sam URL po zmianie danych może pokazać stary wykres. Rozwiązanie: POST `/chart/create` daje za każdym razem nowy URL; przy GET trzeba dodać `&t=<hash danych>`.
4. **Wygasanie linków:** krótkie URL-e z `/chart/create` wygasają (darmowo po kilku dniach), więc stare wiadomości stracą obrazek. Alternatywa: pobrać PNG w Workerze i wysłać go jako załącznik (multipart w edycji odpowiedzi). To większy transfer, ale obrazek zostaje na stałe. Do decyzji.
5. **CPU przy dużych ligach:** liczenie miejsc dla każdego dnia to N dni × sortowanie. Przy dzisiejszej skali to ułamki ms, ale trzeba dodać test wydajności jak `test/private/perf.test.ts`.

## Testy (przy implementacji)
- Konfiguracja wykresu z fikcyjnej ligi: snapshot JSON-a Chart.js.
- Długość URL / rozmiar ładunku dla dużej fikcyjnej ligi (20 graczy, 60 dni).
- `botDisplay` na etykietach.
- Widoczność: publicznie (test z `commands.json` obejmie `/wykres` automatycznie), błąd QuickChart → efemeryczne „Ups…”.
- Brak zapisów do KV.

## Szacunek pracy
| Część | Czas |
|---|---|
| Dane serii (punkty, miejsca, drużyny) + testy | 2–3 h |
| Konfiguracja Chart.js, kolory, czytelność > 10 linii | 2 h |
| Integracja QuickChart (POST, obsługa błędów), komenda, rejestracja | 1–2 h |
| Opcjonalnie: PNG jako załącznik zamiast linku | +2 h |
| **Razem** | **ok. 5–7 h** (z załącznikiem 7–9 h) |

## Decyzje do podjęcia przed implementacją
1. Czy akceptujemy wysyłanie nazw (po `botDisplay`) i punktów do publicznego QuickChart?
2. Link (wygasa) czy załącznik PNG (zostaje)?
3. Które typy wykresu w pierwszej wersji (proponuję `punkty` + `miejsca`)?
