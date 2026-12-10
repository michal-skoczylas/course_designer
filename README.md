# DroneTrack Studio — Projektant Torów Przeszkód 3D

Narzędzie do projektowania torów przeszkód z fizycznych **mat piankowych-puzzli 30×30 cm** (o regulowanej grubości `5–30 mm`, domyślnie `20 mm`) w przestrzeni laboratoryjnej **OptiTrack (Z-up [m])**.

---

## 📐 Wymiary klatki i model puzzlowy (Face-Grid)

* **Klatka fizyczna:** `3.0 × 3.0 × 3.0 m` (widoczna jako siatka obrysowa).
* **Przestrzeń robocza:** `2.4 × 2.4 × 2.4 m` (`8 × 8 × 8` modułów `30 cm` — stały margines `30 cm` od ścian klatki).
* **Model ściankowy (*Face-Grid*):** każda pojedyncza mata `30 × 30 × T` stawiana jest na płaszczyznach siatki (`VX` / `VY` / `H`), a nie jako pełne sześciany:
  * **Słupek 30×30 cm:** 4 ściany na piętro (bez podwójnego liczenia).
  * **Narożnik L:** 2 prostopadłe maty spięte pod kątem `90°`.
  * **Kontrola stabilności puzzli:** aplikacja analizuje graf połączeń krawędziowych i ostrzega przed elementami lewitującymi (czerwone krawędzie) oraz ścianami pionowymi bez podparcia pod kątem `90°` (bursztynowe krawędzie).

---

## 🚀 Uruchamianie

Otwórz plik `index.html` bezpośrednio w przeglądarce (dwuklik w Finderze) lub przez lokalny serwer HTTP:

```bash
cd /Users/michalskoczylas/Documents/studia/thesis/nanocockpit/tools/course_designer
python3 -m http.server 8090
```

---

## ⌨️ Skróty klawiszowe i sterowanie

| Klawisz / Akcja | Funkcja |
| --- | --- |
| `1` – `6` | Narzędzia: `1` Mata, `2` Słupek, `3` Narożnik L, `4` Bramka, `5` Ścianka, `6` / `V` Zaznacz / Przesuń bryłę |
| `X` / `C` | `X` Gumka (lub PPM na matę w trybie budowania), `C` Malowanie kolorem |
| `R` | Obrót orientacji maty (`VX → VY → H`), obrót prefaba lub zaznaczonej bryły o `90°` |
| `Q` / `E` | Poziom wysokości `Z` (lub `±Z` zaznaczonej bryły / punktu trasy w trybie edycji) |
| Strzałki / `Del` | Przesuwanie zaznaczonej bryły co `30 cm` (`XY`) / usunięcie zaznaczonej bryły |
| `Ctrl+Z` / `Ctrl+Y` | Cofnij / Ponów |
| Prawy drag / Scroll | Obrót kamery 3D / Zoom |

---

## 🛸 Planer toru przelotu 3D (zakładka „Trasa 3D”)

W prawym panelu w zakładce **Trasa 3D** można projektować i weryfikować trasę przelotu drona Crazyflie przez zbudowany tor przeszkód:

* **Edycja ręczna i w 3D:** stawiaj punkty `Start`, `Punkt` pośredni i `Meta` na wybranej płaszczyźnie wysokości `Z` (z opcjonalnym przyciąganiem do siatki `15 cm`). Narzędzie **Przesuń** pozwala przeciągać punkty w 3D (`LPM` w poziomie, przeciągnięcie niebieskiej/bursztynowej strzałki gizma 3D lub `Shift + LPM` w osi `Z` aż do `0.00 m`, `Q/E` co `5 cm`, `PPM` usunięcie punktu), a lista punktów umożliwia precyzyjną edycję współrzędnych `X/Y/Z` i zmianę kolejności.
* **Przesuwanie całych brył (`6` / `V`):** zaznacz całą połączoną bryłę (bramkę, słupek, ściankę) jednym kliknięciem (`Shift+LPM` dodaje/odejmuje bryły), przeciągaj ją w `XY` (z `Shift` w osi `Z`), obracaj o `90°` (`R`), duplikuj, maluj lub usuwaj.
* **Automatyczne planowanie A* 3D (`Wyznacz trasę (A* 3D)`):** wyznacza bezkolizyjną trasę pomiędzy `Startem`, opcjonalnymi checkpointami użytkownika i `Metą`, uwzględniając wymiary drona (`Szer`, `Wys`) oraz zadany margines bezpieczeństwa (`Marg.`).
* **Tryby geometrii i podgląd gestów:**
  * **Płynna 3D:** gładka krzywa Catmull-Rom 3D z weryfikacją braku ścinania narożników.
  * **Osiowa (Gesty):** odcinki wzdłuż osi `X/Y/Z` klatki OptiTrack z automatycznym wyliczeniem sekwencji komend lotu i gestów Crazyflie (`takeoff`, `forward`, `back`, `left`, `right`, `up`, `down`, `land`) oraz szacowanego czasu przelotu.
* **Kolorowanie prześwitów i symulacja:** odcinki trasy są kolorowane na bieżąco (`cyjan` = bezpieczny prześwit, `bursztyn` = poniżej marginesu, `czerwony` = kolizja), a symulacja pozwala odtworzyć lot z regulacją tempa (`1×`, `2×`, `4×`) i suwakiem czasu.
* **Odtwarzanie porównawcze (zakładka „Logi”):** przycisk **Odtwórz oba** uruchamia jednocześnie normalnego drona (`LOT` — pomarańczowy) na trajektorii faktycznej z CSV oraz półprzezroczystego drona-ducha (`DUCH` — cyjanowy) na trasie zaplanowanej, z linią odchyłki 3D na żywo (`RMSE`, `Maks. odch.` i bieżąca odchyłka `Δ [cm]`).
* **Gamifikacja i punktacja (zakładka „Wynik”):** ocena przelotu w skali `0–1000 pkt` za dokładność w korytarzu tolerancji (`±5–50 cm`), pokrycie zaplanowanej trasy oraz czas lotu, z rangami `S/A/B/C/D`, odznakami, rankingiem prób i korytarzem tolerancji 3D.

---

## 📡 Podgląd na żywo z OptiTrack (`live_bridge.py`)

Narzędzie `live_bridge.py` odbiera w czasie rzeczywistym ramki pozycji z OptiTrack (`UDP :12111`) oraz telemetrię kontrolera gestów Crazyflie (`UDP :12112`) i przesyła je przez WebSocket (`/ws`, domyślnie `30 Hz`) do sceny 3D w przeglądarce. Gniazda UDP używają `SO_REUSEPORT`, dzięki czemu mostek może działać równolegle obok `optitrack_flight_logger.py` bez konfliktu portów.

### 0. Szybki start jednym poleceniem (`launch_flight_system.py`)

W katalogu głównym `nanocockpit/` znajduje się zintegrowany launcher w stylu ROS, który jednym poleceniem odpala **Live Bridge**, otwiera **DroneTrack Studio** z automatycznym połączeniem (`?live=1`) oraz uruchamia **kontroler lotu gestami** (i opcjonalny logger CSV):

```bash
cd /Users/michalskoczylas/Documents/studia/thesis/nanocockpit
python3 launch_flight_system.py                 # Tryb laboratoryjny (OptiTrack + Crazyflie + Live 3D)
python3 launch_flight_system.py --with-logger   # Laboratorium + automatyczny zapis logów CSV
python3 launch_flight_system.py --sim           # Test przy biurku (Demo OptiTrack + kamerka + --dry-run)
```

Wciśnięcie `Ctrl+C` (lub zamknięcie kontrolera klawiszem `q`) bezpiecznie zatrzymuje kolejno kontroler, logger i mostek.

### 1. Tryb laboratoryjny (uruchamiany ręcznie)

```bash
cd /Users/michalskoczylas/Documents/studia/thesis/nanocockpit/tools/course_designer
python3 live_bridge.py --open
```

Opcjonalnie można wskazać nazwę obiektu (`--body Crazyflie`), oś pionową (`--up-axis y` dla Motive Y-up zamiast domyślnego `z`) lub częstotliwość WebSocket (`--ws-hz 45`). W przeglądarce kliknij przycisk **Live OT** w górnym pasku (lub zakładkę **Live**) i wybierz **Połącz Live**.

### 2. Tryb offline Demo / Replay (poza laboratorium)

Pozwala przetestować cały widok live 3D, alerty kolizji z wirtualnymi przeszkodami i śledzenie korytarza na przykładowym locie z `03.12` (lub dowolnym pliku CSV):

```bash
python3 live_bridge.py --demo --open
# lub własny log:
python3 live_bridge.py --replay-csv courses/flight_session_20261203_140705_sample.csv --rate-mult 2 --open
```

Po otwarciu zakładki **Live** w przeglądarce kliknij **Połącz Live** (albo od razu **Demo (sym. OT)**) oraz **Załaduj trasę pasującą do Demo (03.12)**.

### 3. Co widać na żywo i nagrywanie próby

* **Dron LIVE w 3D** (zielony) z rzutem wysokości na podłogę, bieżącym śladem kolorowanym wg korytarza tolerancji oraz pierścieniem ostrzegawczym, gdy dron zbliży się lub wejdzie w zaprojektowaną przeszkodę z pianki.
* **Duch na planie + linia odchyłki `Δ [cm]`** oraz pływający HUD u góry ekranu (`LIVE Hz`, stan gestu/komendy, bateria, prześwit od przeszkód).
* **Nagrywanie próby (`⏺ Nagrywaj próbę` -> `⏹ Zakończ i oceń`):** zapisuje bieżący lot do listy prób, od razu wylicza wynik `0–1000 pkt` i rangę `S–D`, a przycisk **💾 CSV** pozwala pobrać nagranie na dysk.

---

## 🔗 Przepływ pracy z analizą po locie (`plot_flight_data.py`)

1. Zaprojektuj tor w `index.html` (opcjonalnie wczytaj wcześniejsze logi `flight_session_*.csv` w zakładce **Logi CSV** i kliknij **Dopasuj środek klatki do logów**).
2. Kliknij **Eksport STEP (.stp)** — otrzymasz plik CAD `Z-up` w milimetrach (w tym samym układzie współrzędnych co OptiTrack).
3. Nałóż wyeksportowany tor na wykresy z lotu:

```bash
cd /Users/michalskoczylas/Documents/studia/thesis/nanocockpit/tools/tracking
python3 plot_flight_data.py \
  --csv flight_logs/FL_log_03122026/flight_session_20261203_140705.csv \
  --step ../course_designer/courses/bramka_slalom_klatka_240.stp \
  --open
```
