# Pousser DocuGest sur GitHub

Ce dépôt est déjà initialisé avec la branche `main` et le remote :

```text
origin → https://github.com/Setpars/DocuGest.git
```

## Avant de pousser

1. **Secrets** — `apps/example/.env.local` (Firebase, etc.) est ignoré par Git. Vérifiez :

   ```powershell
   cd "C:\Users\enesra\Downloads\DocuGest_Lawer"
   git status
   ```

   `apps/example/.env.local` ne doit **pas** apparaître. Seul `.env.example` est versionné (placeholders).

2. **Build local** (optionnel mais recommandé) :

   ```powershell
   pnpm install
   pnpm run build:example
   ```

3. **Nouveau dépôt GitHub** — si vous voulez un repo sous *votre* compte au lieu de `Setpars/DocuGest` :

   - Créez un dépôt vide sur [github.com/new](https://github.com/new) (sans README).
   - Changez le remote :

   ```powershell
   git remote set-url origin https://github.com/VOTRE_COMPTE/docugest.git
   ```

## Commit et push

```powershell
cd "C:\Users\enesra\Downloads\DocuGest_Lawer"

git add .
git status   # relire la liste : pas de .env.local, pas de node_modules

git commit -m "DocuGest — auth Firebase, offline, déploiement Vercel/Netlify"

git push -u origin main
```

Si le dépôt distant a déjà des commits divergents :

```powershell
git pull origin main --rebase
git push -u origin main
```

## Avec GitHub CLI

```powershell
gh auth login
gh repo create docugest --private --source=. --remote=origin --push
```

(`--private` recommandé : l’app utilise Firebase et des données métier sensibles.)

## Après l’import (Vercel / Netlify)

Dans le tableau de bord de l’hébergeur, définissez les variables listées dans `apps/example/.env.example` (copiez les valeurs depuis votre `.env.local` local) :

- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_APP_ID`
- `VITE_APP_TITLE`
- `VITE_BUILD_FAKE` = `false`

Voir aussi [DEPLOIEMENT.md](./DEPLOIEMENT.md) et [README-DocuGest.md](./README-DocuGest.md).

## Firebase — domaines autorisés

Après déploiement : Firebase Console → Authentication → Domaines autorisés → ajoutez `*.vercel.app` (ou votre domaine Netlify).
