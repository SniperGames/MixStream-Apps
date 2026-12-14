# MixStream Apps

Aplikacje MixStream dla Windows 10 i 11 x64 oraz Androida 7.0 i nowszych. Obie korzystają ze wspólnego frontendu i istniejącego konta MixStream. Projekt wejściowy frontendu pochodzi z [MixStream](https://github.com/SniperGames/MixStream) w wersji `63a7810bb2e4a88c7e68af70e30888ad4494e614`.

## Windows

[Wydania MixStream Apps](https://github.com/SniperGames/MixStream-Apps/releases) zawierają instalatory `MixStream-Windows-Setup-<wersja>.exe` i sumy kontrolne SHA-256. Instalator dodaje skróty w menu Start i na pulpicie. Google otwiera domyślną przeglądarkę, a zalogowana sesja wraca do okna MixStream przez lokalny adres przekierowania i PKCE.

Ustawienia systemowe i Discord zapisują się na urządzeniu. Biblioteka, kolejka, pozycja utworu i ustawienia odtwarzania używają synchronizacji konta. Status Discord wymaga uruchomionego klienta desktopowego i włączenia integracji w ustawieniach MixStream. Nazwa i link odtwarzanej playlisty pojawiają się tylko po potwierdzeniu jej widoczności w katalogu publicznym i zgodnie z ustawieniami Discorda w aplikacji.

Kompilacje testowe mogą wyświetlić ostrzeżenie SmartScreen, ponieważ instalator nie ma certyfikatu Authenticode. Aktualizacje w stabilnym kanale weryfikują podpis Ed25519 manifestu oraz SHA-512 instalatora. Aplikacja może pobrać aktualizację automatycznie po włączeniu tej opcji. Użytkownik wybiera moment instalacji.

## Android

Pobierz plik `MixStream-Android-<wersja>.apk` z [wydań Androida](https://github.com/SniperGames/MixStream-Apps/releases?q=android). Otwórz APK na telefonie i potwierdź instalację. Android może poprosić o zezwolenie na instalację z przeglądarki lub menedżera plików. Po instalacji wybierz **Zaloguj przez Google** i użyj tego samego konta co w pozostałych wersjach. Aplikacja zapisuje dane sesji Google w pamięci szyfrowanej kluczem z Android Keystore.

**Ustawienia → Aktualizacje MixStream** sprawdzają wydania Androida. Aplikacja pobiera APK i weryfikuje sumę SHA-256, podpis, identyfikator oraz numer wersji przed otwarciem systemowego instalatora. Jeżeli Android poprosi o zezwolenie na instalację z MixStream, wróć do aplikacji i ponownie wybierz **Pobierz i zainstaluj**.

SoundCloud i YouTube korzystają z osadzonych odtwarzaczy. Podczas odtwarzania MixStream udostępnia systemowe kontrolki Androida. Jeśli YouTube zatrzyma utwór przy blokowaniu ekranu, MixStream podejmuje próbę wznowienia od zapisanej pozycji i zachowuje kolejkę.

Opcję statusu słuchania włączysz w **Ustawienia → Discord**. Discord na telefonie musi być zainstalowany i zalogowany. Wybierz, które informacje o utworze udostępniać. Link do playlisty pojawia się po potwierdzeniu jej publicznej widoczności. Pauza, zakończenie utworu lub wyłączenie opcji usuwa status.

### Budowanie i wydawanie

- Użyj Node.js 24, JDK 21, Android SDK 36 i Android Build Tools 36.0.0. Po `npm ci` uruchom `npm run android:sync` i otwórz `apps/android` w Android Studio lub wykonaj `npm run android:debug` na Linuxie.
- Pakiet produkcyjny to `io.github.snipergames.mixstream`. Supabase dopuszcza adres `io.github.snipergames.mixstream://auth/callback`. Lokalna kompilacja debug używa osobnego identyfikatora pakietu.
- Wydanie uruchamia gałąź `release/android-X.Y.Z`. Podnieś `versionName` oraz `versionCode` w `apps/android/app/build.gradle`. Kod wersji to `X * 1000000 + Y * 1000 + Z`.
- Workflow pobiera klucz PKCS#12 i hasło z sekretu `MIXSTREAM_ANDROID_SIGNING`. Produkcyjne APK używają klucza o odcisku SHA-256 zapisanym w workflow. Właściciel ma prywatną kopię klucza i hasła do odzyskiwania. Odtwórz sekret z tej kopii przy przenosinach CI. Utrata klucza uniemożliwi aktualizację już zainstalowanych APK.
- Do lokalnej kompilacji Androida z Discordem ustaw `DISCORD_SDK_AAR` na bezwzględną ścieżkę do oficjalnego `discord_partner_sdk.aar` w wersji 1.11.25595. Ta kompilacja używa NDK 27.3.13750724 i CMake 3.31.5.
- Wydanie Androida pobiera kopię SDK z sekretu `MIXSTREAM_ANDROID_DISCORD_SDK`. Sekret JSON zawiera `url` do zaszyfrowanej kopii, `key` do odszyfrowania i sumę `sha256` zaszyfrowanego pliku. Przed kolejną kompilacją udostępnij świeży tymczasowy link w sekrecie `MIXSTREAM_ANDROID_DISCORD_SDK_URL`. Workflow sprawdza sumę zaszyfrowanej kopii i oryginalnego SDK.
- GitHub Actions instaluje i otwiera podpisane APK na emulatorze przed opublikowaniem tagu `android-X.Y.Z`.

### Test na Samsungu Galaxy S23 Ultra

1. Zainstaluj APK, zaloguj się przez Google i sprawdź swoje playlisty. Dodaj utwór do kolejki na telefonie, a potem sprawdź kolejkę na stronie lub w aplikacji Windows.
2. Odtwórz utwór SoundCloud, zgaś ekran i sprawdź następny utwór, pauzę oraz przyciski słuchawek. Odłącz słuchawki i sprawdź, czy odtwarzanie się wstrzyma.
3. Zmień źródło w obie strony. Przy YouTube zgaś ekran i sprawdź, czy gra ten sam utwór oraz czy następny uruchamia się bez odblokowania telefonu.
4. Sprawdź aktualizacje w ustawieniach. Po wydaniu kolejnej wersji zainstaluj ją z aplikacji i sprawdź zachowanie sesji i kolejki.

## Rozwój

1. Użyj Node.js 24 i uruchom `npm ci`.
2. Opcjonalnie skopiuj `.env.example` do `.env.local` i ustaw istniejący adres Supabase oraz klucz typu publishable.
3. Uruchom `npm run desktop` lub `npm run windows:build` na Windows.
4. Uruchom `npm test`, `npm run test:desktop` i `npm run test:e2e`.

Przekierowanie Supabase dla Windows to `http://127.0.0.1:43877/auth/callback`. Funkcja `get_my_public_playlist_id` sprawdza właściciela w istniejącym katalogu. Zmiany produkcyjnej bazy i konfiguracji wymagają uzgodnienia z właścicielem.

Sekret `MIXSTREAM_WINDOWS_UPDATE_KEY` w GitHub Actions zawiera prywatny klucz Ed25519 w PEM zakodowany w Base64. Klucz publiczny znajduje się w `apps/windows/update-public.pem`. Workflow buduje i testuje wydania Windows. Gałąź `release/windows-X.Y.Z` włącza gotowe wydanie `windows-preview-X.Y.Z` w aktualizatorze po weryfikacji podpisanego manifestu oraz instalatora. Kolejny test sprawdza aktualizację z publicznego wydania 1.0.0. Utrzymuj istniejący klucz przy kolejnych wydaniach.

Odtwarzanie korzysta z osadzonych odtwarzaczy YouTube i SoundCloud. Dostępność utworów, ich uprawnienia do osadzenia i zachowanie multimediów zależą od źródeł.

## MixStream Wrapped

[Zasady naliczania statystyk i prywatność](https://github.com/SniperGames/MixStream/blob/main/LISTENING.md).
