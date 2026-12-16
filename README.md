# Nano Player pour iPhone

La version iPhone de ton baladeur façon iPod Nano. C'est une web app : elle est hébergée
gratuitement sur GitHub Pages, et tu l'ajoutes à ton écran d'accueil depuis Safari.
Elle s'ouvre alors en plein écran, comme une vraie app.

La version Windows n'est pas touchée : elle reste dans son propre dossier et continue de marcher pareil.

> Il faut **Spotify Premium**, et l'app **Spotify doit être ouverte** sur l'iPhone
> (iOS ne permet pas de la lancer en arrière-plan à ta place). Si rien ne joue,
> le baladeur te propose d'ouvrir Spotify : lance un titre, puis reviens.

## 1. Mettre le projet sur GitHub (une seule fois)

1. Sur <https://github.com>, clique **New** (nouveau dépôt). Nom : `nano-player`, coche **Public**, puis **Create repository**.
2. Clique **uploading an existing file**, glisse **tout le contenu** de ce dossier
   (les fichiers *et* le dossier `icons`, pas le dossier parent), puis **Commit changes**.
   Vérifie que le petit fichier `.nojekyll` est bien parti aussi (sinon ce n'est pas grave).
3. Dans le dépôt : **Settings → Pages**. Sous **Build and deployment**, choisis
   **Deploy from a branch**, branche **main**, dossier **/ (root)**, puis **Save**.
4. Attends 1 à 2 minutes. L'adresse s'affiche en haut de la page, du genre
   `https://ton-pseudo.github.io/nano-player/`

## 2. Ajouter l'adresse dans ton app Spotify

1. Va sur <https://developer.spotify.com/dashboard>, ouvre ton app **Nano Player**, puis **Settings → Edit**.
2. Dans **Redirect URIs**, ajoute l'adresse GitHub Pages **exactement**, avec le `/` final :
   `https://ton-pseudo.github.io/nano-player/`
3. **Garde** l'ancienne adresse `http://127.0.0.1:8888/callback` : c'est celle de la version PC. Clique **Save**.

Tu réutilises le même Client ID que sur le PC.

## 3. Installer sur l'iPhone

1. Ouvre l'adresse GitHub Pages dans **Safari**.
2. Touche **Partager** (carré avec une flèche), puis **Sur l'écran d'accueil**, puis **Ajouter**.
3. Ouvre **Nano** depuis l'écran d'accueil (pas depuis Safari) et fais la configuration **dedans** :
   - copie ton Client ID sur le tableau de bord Spotify, puis **Coller le Client ID**
     (ou **Taper le Client ID** pour le saisir) ;
   - **Se connecter** : la page Spotify s'ouvre, touche **Accepter**, et tu reviens au baladeur.

L'app installée et Safari ne partagent pas leurs données : c'est pour ça qu'il faut se connecter depuis l'icône.

## 4. Utilisation

| Action | Comment |
| --- | --- |
| Ouvrir une ligne | Touche-la directement |
| Défiler | Tourne la molette avec le doigt, ou glisse sur l'écran (à gauche / droite dans Cover Flow) |
| Valider | Bouton central |
| Retour | MENU |
| Lecture / pause, suivant, précédent | ⏯ ⏭ ⏮ sur la molette |
| Volume | Sur **En lecture**, tourne la molette |
| Options d'un titre | Appui long sur le titre |
| Verrouiller | Petit bouton **hold** en haut du boîtier |

Tout le reste est comme sur le PC : pages album / artiste / playlist, Cover Flow, recherche,
likes, file d'attente, ajout à une playlist, minuterie, paroles, casse-briques, 9 coloris,
écran sombre, modèle rétro.

Pas sur iPhone : raccourcis clavier, mode mini, icône près de l'horloge, notifications,
choix de la taille (le baladeur s'adapte tout seul à l'écran).

## Mettre à jour

Remplace les fichiers dans le dépôt GitHub (**Add file → Upload files**). L'app se met à jour
à la prochaine ouverture (ferme-la complètement et relance-la si besoin).
