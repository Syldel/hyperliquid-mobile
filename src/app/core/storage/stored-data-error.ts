/**
 * Une donnée rangée sur l'appareil que ce build ne sait pas lire ou refuse de réécrire : une forme
 * plus récente que la sienne, ou une forme abîmée. **Son message s'adresse à l'utilisateur** et
 * dit quoi faire (mettre l'app à jour, le plus souvent).
 *
 * Distincte d'une erreur quelconque parce que l'écran la montre telle quelle : sans elle, une
 * watchlist enregistrée par une version plus récente de l'app s'affichait « The answer could not be
 * read. » (`loadFailureReason`), la phrase d'une réponse réseau illisible, qui envoie chercher du côté
 * du serveur alors que la réponse est sur le téléphone (mesuré le 2026-12-15).
 */
export class StoredDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StoredDataError';
  }
}
