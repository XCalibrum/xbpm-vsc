# XBPM dla VS Code

[XBPM](https://github.com/XCalibrum/abpm) obok Twoich czatów w VS Code: logujesz się, uruchamiasz proces i czytasz
wynik. Panel wygląda i działa jak [XBPM Desktop](https://github.com/XCalibrum/xbpm-desktop).

English: [README.md](README.md).

**Wymaga VS Code 1.106 lub nowszego i XBPM, który zna klienta `xbpm-vscode`. Jeszcze niewydane.**

## Jak używać

1. Kliknij zakładkę **XBPM** na prawym pasku bocznym (można ją przeciągnąć gdzie indziej) albo przycisk **XBPM** na
   pasku stanu.
2. Kliknij **Otwórz ustawienia**, wpisz adres swojego XBPM i kliknij **Zaloguj**. Przeglądarka poprosi o zalogowanie
   i zgodę, potem wrócisz do VS Code.
3. Wpisz tekst, wybierz proces, wypełnij jego formularz, jeśli go ma, i przeczytaj wynik.

Widać procesy udostępnione w aplikacji na pulpicie. Ustawienie **XBPM: Open In** wybiera, gdzie polecenie
**XBPM: Otwórz** pokazuje panel: pasek boczny, karta obok albo pierwsza, druga lub trzecia kolumna.

## Bezpieczeństwo

- Logowanie to OAuth 2.0 z PKCE i jednorazowym adresem na `127.0.0.1`. Token odświeżający jest w sejfie VS Code,
  osobno dla każdego serwera.
- Adres serwera jest ustawieniem użytkownika. Otwarte repozytorium nie może go zmienić.
- Okna rysuje webview, który nie łączy się z żadnym adresem. Wszystkie wywołania wychodzą z procesu rozszerzenia.
- Przy pracy zdalnej (SSH, WSL, kontenery) rozszerzenie działa na Twoim komputerze.
- Ustawienia i historia uruchomień (wpisane teksty i wyniki) to zwykłe pliki w katalogu danych rozszerzenia.

## Budowanie

Sklonuj [xbpm-desktop](https://github.com/XCalibrum/xbpm-desktop) obok tego repozytorium (commit przypięty w
`desktop.json`) albo wskaż go zmienną `XBPM_DESKTOP_DIR`. Instalacja zależności tam nie jest potrzebna.

```sh
npm ci
npm test
npm run lint
npm run package   # dist/xbpm-vsc.vsix
code --install-extension dist/xbpm-vsc.vsix
```

## Licencja

Apache License 2.0, zobacz [LICENSE](LICENSE) i [NOTICE](NOTICE).
