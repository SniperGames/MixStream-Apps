# MixStream Apps

Instalowalna wersja MixStream dla Windows 10 i 11 x64. Aplikacja zawiera własną kopię frontendu i korzysta z istniejącego konta MixStream. Projekt wejściowy frontendu pochodzi z [MixStream](https://github.com/SniperGames/MixStream) w wersji `63a7810bb2e4a88c7e68af70e30888ad4494e614`.

## Windows

[Wydania MixStream Apps](https://github.com/SniperGames/MixStream-Apps/releases) zawierają instalatory `MixStream-Windows-Setup-<wersja>.exe` i sumy kontrolne SHA-256. Instalator dodaje skróty w menu Start i na pulpicie. Google otwiera domyślną przeglądarkę, a zalogowana sesja wraca do okna MixStream przez lokalny adres przekierowania i PKCE.

Ustawienia systemowe i Discord zapisują się na urządzeniu. Biblioteka, kolejka, pozycja utworu i ustawienia odtwarzania używają synchronizacji konta. Status Discord wymaga uruchomionego klienta desktopowego i włączenia integracji w ustawieniach MixStream. Nazwa i link odtwarzanej playlisty pojawiają się tylko po potwierdzeniu jej widoczności w katalogu publicznym i zgodnie z ustawieniami Discorda w aplikacji.

Kompilacje testowe mogą wyświetlić ostrzeżenie SmartScreen, ponieważ instalator nie ma certyfikatu Authenticode. Aktualizacje w stabilnym kanale weryfikują podpis Ed25519 manifestu oraz SHA-512 instalatora. Aplikacja może pobrać aktualizację automatycznie po włączeniu tej opcji. Użytkownik wybiera moment instalacji.

## Rozwój

1. Użyj Node.js 24 i uruchom `npm ci`.
2. Opcjonalnie skopiuj `.env.example` do `.env.local` i ustaw istniejący adres Supabase oraz klucz typu publishable.
3. Uruchom `npm run desktop` lub `npm run windows:build` na Windows.
4. Uruchom `npm test`, `npm run test:desktop` i `npm run test:e2e`.

Przekierowanie Supabase dla Windows to `http://127.0.0.1:43877/auth/callback`. Funkcja `get_my_public_playlist_id` sprawdza właściciela w istniejącym katalogu. Zmiany produkcyjnej bazy i konfiguracji wymagają uzgodnienia z właścicielem.

Sekret `MIXSTREAM_WINDOWS_UPDATE_KEY` w GitHub Actions zawiera prywatny klucz Ed25519 w PEM zakodowany w Base64. Klucz publiczny znajduje się w `apps/windows/update-public.pem`. Workflow buduje i testuje wydania Windows. Gałąź `release/windows-X.Y.Z` włącza gotowe wydanie `windows-preview-X.Y.Z` w aktualizatorze po weryfikacji podpisanego manifestu oraz instalatora. Kolejny test sprawdza aktualizację z publicznego wydania 1.0.0. Utrzymuj istniejący klucz przy kolejnych wydaniach.

Odtwarzanie korzysta z osadzonych odtwarzaczy YouTube i SoundCloud. Dostępność utworów, ich uprawnienia do osadzenia i zachowanie multimediów zależą od źródeł. Android stanowi kolejny etap po weryfikacji Windows.

## MixStream Wrapped

[Zasady naliczania statystyk i prywatność](https://github.com/SniperGames/MixStream/blob/main/LISTENING.md).
