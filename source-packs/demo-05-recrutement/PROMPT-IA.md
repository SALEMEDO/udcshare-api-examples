# PROMPT IA — Construire un portail de recrutement multi-modèles avec l'API UDCShare (démo 05)

Agis comme un architecte logiciel senior spécialisé dans les portails de recrutement et les intégrations API de fichiers. Crée un nouveau projet autonome. Ne copie pas le code, les comptes, la plateforme ou les bases de NOVATECH. Ce prompt décrit le besoin métier ; tu dois trouver les contrats techniques réels dans les sources officielles UDCShare avant de coder.

## 1. Recherche documentaire obligatoire sur UDCShare

Commence par :
1. Ouvrir https://udcshare.com/api/docs.
2. Lire Swagger / OpenAPI JSON à https://udcshare.com/api/openapi.json.
3. Consulter la Developer Console UDCShare avec les droits du propriétaire : projet, ressource API, mode Drive individuel ou entreprise, environnement, permissions, tailles maximales, quotas, statut du Drive.
4. Confirmer précisément la création de fichiers, l'identifiant et les champs de réponse, le téléchargement, la suppression, les limites multipart, les codes d'erreur, les scopes et la gestion d'identité externe.
5. Utiliser les endpoints et champs confirmés. Ne jamais inventer une route, un champ de réponse ou une permission. Si la console ou la documentation n'explique pas un comportement, demande une confirmation au propriétaire avant de l'implémenter.

## 2. Objectif métier

Construire un portail de recrutement digital qui permet à une entreprise de publier plusieurs campagnes et de recevoir des candidatures adaptées à chacune. Il ne s'agit pas d'une simple Dropzone CV.

Le responsable doit pouvoir créer plusieurs offres indépendantes, choisir un modèle, modifier les pièces et questions, publier et clôturer une campagne. Les candidats ouvrent un lien public sans devoir créer un compte UDCShare ni se connecter à Google. Chaque dossier conserve une référence unique, les réponses et les références de toutes les pièces envoyées.

## 3. Modèles de campagne à proposer

Fournis ces modèles comme points de départ éditables, et non comme des formulaires rigides :

### Offre d'emploi
- Pièces : CV obligatoire ; lettre de motivation facultative/obligatoire selon l'offre ; diplômes et attestations facultatifs.
- Questions : années d'expérience, date de disponibilité, compétences et prétention salariale facultative.

### Stage professionnel
- Pièces : CV, lettre de motivation, attestation d'études/carte étudiant ; convention de stage facultative.
- Questions : établissement, filière, niveau d'études, durée souhaitée et date de début.

### Recrutement marketing
- Pièces : CV, portfolio/exemples de campagnes, lettre facultative.
- Questions : expérience, outils maîtrisés, mini-brief de campagne, audience, exemple de message, indicateurs de réussite.
- Prévois une étape d'évaluation séparée après présélection pour les exercices plus longs.

### Candidature spontanée
- Pièces : CV, lettre de présentation, portfolio facultatif.
- Questions : service, fonction souhaitée, compétences apportées et disponibilité.

### Concours ou sélection
- Pièces : pièce d'identité, diplôme/attestation, CV facultatif si l'organisateur le demande.
- Questions : numéro de dossier, spécialité, niveau de qualification et centre.

### Formulaire personnalisé
Permets au recruteur d'ajouter des questions typées (réponse courte, paragraphe, nombre, date, oui/non, choix) et des pièces facultatives. Valide toute configuration côté serveur.

## 4. Parcours candidat

- Étape 1 : lire l'offre, ses dates, ses conditions et les pièces exigées.
- Étape 2 : renseigner identité et coordonnées, puis répondre aux questions de l'offre.
- Étape 3 : ajouter chaque document dans son emplacement dédié. Affiche clairement obligatoire/facultatif, formats acceptés, taille maximale et progression.
- Étape 4 : vérifier le récapitulatif, accepter l'information de traitement des données et soumettre.
- Afficher une référence de candidature et un reçu après confirmation réelle de toutes les pièces.
- Ne dis jamais au candidat qu'un dossier est transmis si UDCShare n'a pas confirmé les dépôts.
- Un lien fermé, expiré ou révoqué doit afficher une explication sans exposer les données internes.

## 5. Espace responsable

- Authentification obligatoire.
- Plusieurs campagnes dans le compte/organisation.
- Choisir, éditer et clôturer les offres.
- Voir nombre de dossiers, reçus aujourd'hui, reçus sur les sept derniers jours et décomptes par étape.
- Lister les candidats, filtrer et rechercher par référence, nom, email, ville ou poste.
- Consulter les réponses et télécharger chaque document depuis UDCShare via le backend.
- Attribuer une étape : reçu, en examen, présélectionné, épreuve, entretien, offre, recruté ou non retenu.
- Ajouter note et score interne ; ne jamais rendre les notes recruteur publiques au candidat.
- Exporter les candidatures en CSV.
- Prévoir une procédure pour les uploads partiels ou les timeouts sans créer de faux dossiers confirmés ni de doublons.

## 6. Stockage UDCShare — architecture obligatoire

Pour une entreprise qui centralise de nombreux candidats, vérifie dans la Developer Console le mode **Drive entreprise**. Le fichier binaire doit être envoyé depuis le backend du portail vers le endpoint de dépôt de fichiers de la ressource UDCShare, par exemple le contrat documenté `POST /apps/{clientId}/files` si la documentation actuelle le confirme.

- API Client ID et clé API privée sont uniquement des secrets/configurations serveur.
- Le navigateur ne doit jamais connaître la clé API.
- Utilise un `X-External-User-ID` opaque et stable au niveau de l'entreprise/organisation pour centraliser les documents dans le périmètre partagé si la documentation UDCShare le permet.
- Ne dérive pas cet identifiant d'un champ modifiable par le candidat.
- La base PostgreSQL conserve les profils de candidature, réponses, schéma de questions utilisé au moment de la soumission, étapes, scores, consentement, métadonnées et identifiants de fichiers UDCShare.
- Ne stocke pas les octets du CV ou des lettres dans PostgreSQL, Supabase Storage ou un autre service de fichiers en parallèle.
- Le téléchargement vérifie d'abord que le recruteur est propriétaire de la campagne, puis utilise la référence UDCShare enregistrée pour récupérer le fichier par le backend.
- Respecte les quotas, la taille maximale réelle, les types de fichiers et les erreurs API.

## 7. Sécurité et protection des données

Ajoute sessions sécurisées, mots de passe hachés, HTTPS, CSRF adapté, rate limit distribué, anti-robot, limites de fichiers, validation MIME/extension et contenu si possible, protection des liens candidats, contrôle d'accès par organisation, logs sans secrets, conservation/suppression, export et droits des candidats. Pour plusieurs entreprises, isole chaque tenant dans les requêtes et dans la base.

## 8. Livrables à fournir

- Frontend HTML/CSS/JavaScript ou framework équivalent.
- Backend serveur avec routes authentifiées et routes publiques de candidature.
- PostgreSQL `schema.sql`.
- `.env.example` sans valeur secrète réelle.
- README précis de configuration et de déploiement.
- Tests des règles de formulaire, droits du recruteur, upload, erreurs UDCShare et exports.
- Tableau de correspondance entre les actions métier et les endpoints UDCShare effectivement documentés.
- Un exemple de campagne pour chacun des modèles, sans données personnelles réelles préremplies.

Travaille dans cet ordre : recherche officielle UDCShare, architecture, schéma SQL, backend, formulaire candidat, tableau recruteur, tests, documentation. Ne prétends pas qu'un appel API est réussi sans l'avoir réellement vérifié.
