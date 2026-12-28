# XBPM dla VS Code

[XBPM](https://github.com/XCalibrum/abpm) obok Twoich czatów w VS Code: wysyłasz kod do procesu, czytasz wynik
i wstawiasz go z powrotem. Panel wygląda i działa jak [XBPM Desktop](https://github.com/XCalibrum/xbpm-desktop).

English: [README.md](README.md).

**Wymaga VS Code 1.106 lub nowszego i XBPM 0.5.9 lub nowszego.**

## Instalacja

W VS Code otwórz **Rozszerzenia**, wyszukaj **XBPM** wydawcy **calibrum** i kliknij **Zainstaluj** albo zacznij od
[Marketplace](https://marketplace.visualstudio.com/items?itemName=calibrum.xbpm-vsc). Bez dostępu do Marketplace weź plik VSIX ze strony
[wydań](https://github.com/XCalibrum/xbpm-vsc/releases/latest) i wybierz **Zainstaluj z pliku VSIX**.

## Jak używać

1. Kliknij zakładkę **XBPM** na prawym pasku bocznym (można ją przeciągnąć gdzie indziej) albo przycisk **XBPM** na
   pasku stanu.
2. Kliknij **Otwórz ustawienia**, wpisz adres swojego XBPM i kliknij **Zaloguj**. Przeglądarka poprosi o zalogowanie
   i zgodę, potem wrócisz do VS Code.
3. Wpisz tekst albo weź go z edytora, wybierz proces, zobacz, co zostanie wysłane, i kliknij **Uruchom**.

![Formularz procesu z metodą wziętą z edytora i podsumowaniem tego, co pójdzie do XBPM](docs/pl-form.png)

**Tekst z edytora.** Każde pole tekstowe ma przycisk **Z edytora**: zaznaczenie, metoda albo klasa pod kursorem, cały
plik, nazwa, ścieżka albo lista otwartych kart. Pliki i karty można też dołączyć jako załączniki. To samo jest w menu
edytora, eksploratora i kart (**XBPM**), w palecie poleceń i pod `Ctrl+K X` (`Cmd+K X`). Metody i klasy wymagają
rozszerzenia, które zna dany język. Zaznaczenie i cały plik działają zawsze.

**Wynik.** Możesz go skopiować, otworzyć w karcie, porównać z wysłanym tekstem albo wstawić w jego miejsce. Gdy wynik ma
dokładnie jeden blok kodu, porównywany i wstawiany jest sam kod. Niżej są pliki i kroki przebiegu.

![Wynik przebiegu porównany z wysłanym tekstem](docs/pl-result.png)

**Reszta XBPM Desktop.** Zadania, rozmowy z agentami, piloty dodatku Pilot i historia. Pasek stanu pokazuje, ile zadań na
Ciebie czeka i czy coś jest w toku. O nowym zadaniu dowiesz się raz, niezależnie od liczby otwartych okien.

**Przypięte akcje.** W ustawieniach panelu, w zakładce **Akcje**, przypniesz proces razem z tym, co bierze z edytora, i
z typami plików. Akcja jest w żarówce (`Ctrl+.`) i pod poleceniem **XBPM: Uruchom przypiętą akcję**, a po włączeniu
także nad klasami i metodami.

Widać procesy udostępnione w aplikacji na pulpicie. Ustawienie **XBPM: Open In** wybiera, gdzie polecenie
**XBPM: Otwórz** pokazuje panel: pasek boczny, karta obok albo pierwsza, druga lub trzecia kolumna.

## Bezpieczeństwo

- Nic nie wychodzi samo. Przed uruchomieniem z czymś wziętym z edytora widzisz adres, teksty i pliki z rozmiarami.
  Załączniki zostają na Twoim komputerze, dopóki nie klikniesz **Uruchom** albo **Wyślij**.
- Tekst ponad limit XBPM nigdy nie jest ucinany. Możesz go skrócić albo dołączyć jako plik.
- Pliki takie jak `.env` i klucze prywatne oraz teksty z czymś, co wygląda na token, wymagają potwierdzenia. To
  sprawdzenie nazw i znanych wzorców, nie znajdzie każdego sekretu.
- **Wstaw** działa tylko wtedy, gdy dokument nie zmienił się od uruchomienia.
- Logowanie to OAuth 2.0 z PKCE i jednorazowym adresem na `127.0.0.1`. Token odświeżający jest w sejfie VS Code,
  osobno dla każdego serwera.
- Adres serwera i linie nad klasami to ustawienia użytkownika, a przypięte akcje trzyma rozszerzenie. Otwarte
  repozytorium nie może zmienić żadnej z tych rzeczy.
- Okna rysuje webview, który nie łączy się z żadnym adresem. Wszystkie wywołania wychodzą z procesu rozszerzenia. Gdy
  jesteś zalogowany, co minutę pyta ono Twój XBPM o nowe zadania (można to wyłączyć w ustawieniach panelu).
- Przy pracy zdalnej (SSH, WSL, kontenery) rozszerzenie działa na Twoim komputerze.
- Ustawienia, przypięte akcje i historia uruchomień (wpisane teksty i wyniki) to zwykłe pliki w katalogu danych
  rozszerzenia.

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

## Wydanie

Ustaw wersję w `package.json` i `CHANGELOG.md`, potem wypchnij tag `vX.Y.Z`. GitHub Actions testuje, buduje i wydaje
VSIX z sumą SHA-256 i poświadczeniem budowania. Publikacja w Marketplace korzysta z Trusted Publishing (bez zapisanego
tokenu) i rusza tylko wtedy, gdy zmienna repozytorium `MARKETPLACE_PUBLISH` ma wartość `true`.

## Licencja

Apache License 2.0, zobacz [LICENSE](LICENSE) i [NOTICE](NOTICE).
