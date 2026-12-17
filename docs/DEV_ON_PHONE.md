# Working on this repository from a phone (Termux and Acode)

Some steps cannot be done from the chat assistant (running things on your device, enabling repository settings, reading CI results). This guide covers doing them with **Termux** (shell) and **Acode** (editor).

## 1. Set up Termux
```bash
pkg update && pkg upgrade
pkg install git golang make curl gh
gh auth login            # follow the prompts; prefer a token limited to this repository
```
Never paste tokens or passwords into chat, issues or files in this repository.

## 2. Get the code
```bash
git clone https://github.com/Donsisi/My-Lawyer.git
cd My-Lawyer
```

## 3. Run the checks
```bash
make test                 # gofmt check, go vet and race-enabled tests
make run                  # starts the core service on 127.0.0.1:8080
curl -s localhost:8080/healthz
```
If `-race` is not supported on your device, run `cd services/core && go test ./...` instead.

## 4. Edit with Acode
Open the `My-Lawyer` folder from Termux's home directory in Acode (use the file provider that shows Termux if it is listed). Edit, save, then commit from Termux:
```bash
git status
git add -A
git commit -m "describe the change"
git pull --rebase && git push
```
Run `make test` before every push. CI runs the same checks.

## 5. What does not work well on a phone
- `make dev-up` needs Docker (PostgreSQL, Keycloak, SpiceDB). Docker generally does not run inside Termux without special setup, so run the dev stack on a PC or a small VPS and connect to it.
- Keep the repository private before real data or credentials are ever used (GitHub: Settings, General, Danger Zone, Change visibility).

## 6. Things only you can do from the GitHub app or site
- Check the first run of the CI workflow in the Actions tab.
- Enable **private vulnerability reporting** (Settings, Security).
- Protect the `main` branch (require pull requests and passing CI).
