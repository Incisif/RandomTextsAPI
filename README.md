# RandomTextsAPI

L'API de [Fastype](https://fastype.desem.dev), un site pour apprendre à taper au clavier
([code du site](https://github.com/Incisif/fastype)).

Elle garde les textes de l'entraînement libre, les comptes et la progression des utilisateurs.

**Outils :** Node 24, TypeScript, Express, Firebase (Functions, Auth, Firestore).

## Installer et vérifier

```bash
cd functions
npm ci
npm run build
npm test
```

Les tests n'utilisent ni Internet ni la vraie base. GitHub les lance à chaque pull request.

## Les adresses

« Connecté » : la requête contient l'en-tête `Authorization: Bearer <jeton Firebase>`.
« Soi-même » : connecté, et seulement pour son propre compte. « Admin » : le jeton a le rôle `admin`.

### Textes

| Méthode | Adresse | Accès | Rôle |
|---|---|---|---|
| GET | `/texte/getAllTexts` | public | tous les textes |
| GET | `/texte/getText/:id` | public | un texte |
| POST | `/texte/addText` | admin | ajouter un texte |
| DELETE | `/texte/deleteText/:id` | admin | supprimer un texte |

### Utilisateurs

| Méthode | Adresse | Accès | Rôle |
|---|---|---|---|
| POST | `/user/createUser` | public (connecté pour un compte Google) | créer un compte |
| GET | `/user/userExists/:email` | soi-même | savoir si le compte est déjà enregistré |
| GET | `/user/progress/:uid` | soi-même | lire sa progression |
| PUT | `/user/progress/:uid` | soi-même | ajouter la progression d'un appareil, sans rien effacer |
| GET | `/user/getSessionStats/:uid` | soi-même | lire ses séances d'entraînement libre |
| PUT | `/user/updateSessionStats/:uid` | soi-même | ajouter une séance |
| DELETE | `/user/account/:uid` | soi-même | supprimer son compte et ses données |
| GET | `/user/getUser/:id` | admin | lire un utilisateur |
| PATCH | `/user/updateUser/:id` | admin | modifier un utilisateur |
| DELETE | `/user/deleteUser/:id` | admin | supprimer un utilisateur |

### Réponses d'erreur

| Code | Sens |
|---|---|
| 400 | contenu invalide |
| 401 | jeton absent, faux ou expiré |
| 403 | accès refusé |
| 404 | introuvable |
| 409 | un compte existe déjà avec cet email |
| 429 | trop de créations de compte, réessayer plus tard |

## Changer les textes

Les textes sont dans `texts/texts.json`, et leurs règles dans `texts/rules.js`.
Il faut d'abord se connecter avec `npx firebase login`, depuis `functions/`.

```bash
npm run texts                  # montre ce qui changerait, sans rien écrire
npm run texts -- --envoyer     # sauvegarde la base, puis envoie
```

La base devient identique au fichier : un texte absent du fichier est supprimé de la base.

Pour ajouter un texte, utiliser cette commande et non `/texte/addText` : cette adresse, plus
ancienne, n'enregistre pas le niveau de difficulté dont Fastype a besoin.

## Mettre en ligne

```bash
cd functions
npm run deploy
```

La clé du compte de service est un secret Firebase nommé `SERVICE_ACCOUNT_KEY`. Elle ne doit
jamais être dans le dépôt.

## Sécurité

- `firestore.rules` interdit tout accès direct à la base : il faut passer par l'API.
- Seul le site Fastype peut appeler l'API depuis un navigateur (CORS).
- Les créations de compte sont limitées par adresse IP et au total.
- La fonction a 5 instances au maximum, pour limiter la facture.
