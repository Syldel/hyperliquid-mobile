import { describeDeletion } from './strategy-deletion.util';

const NOTHING = { onAccount: true, pairs: [], charts: [], published: null };

describe('describeDeletion', () => {
  it('says a strategy of the account leaves the other devices too', () => {
    expect(describeDeletion(NOTHING)).toEqual([
      'It is deleted from your account and your other devices too. This cannot be undone.',
    ]);
  });

  it('says a strategy that was never sent is only here', () => {
    expect(describeDeletion({ ...NOTHING, onAccount: false })).toEqual([
      'It is only on this device. This cannot be undone.',
    ]);
  });

  // La crainte devant « Delete » quand le bot tourne : une paire garde sa copie.
  it('names the pairs made from it, and says the bot is not affected', () => {
    const lines = describeDeletion({ ...NOTHING, pairs: ['ETH', 'xyz:BRENTOIL'] });
    expect(lines[1]).toBe(
      'Bot pairs made from it (ETH, xyz:BRENTOIL) keep their own copy: nothing changes for the bot.',
    );
  });

  it('names the charts that lose it', () => {
    const lines = describeDeletion({ ...NOTHING, charts: ['BTC', 'xyz:BRENTOIL'] });
    expect(lines[1]).toBe('Charts that lose it: BTC, xyz:BRENTOIL.');
  });

  // Inconnu n'est pas « aucun » : se taire ferait croire qu'aucune paire n'en vient.
  it('stays true without naming what it could not read', () => {
    expect(
      describeDeletion({ ...NOTHING, pairs: null, charts: null, published: 'unknown' }).slice(1),
    ).toEqual([
      'Bot pairs made from it keep their own copy: nothing changes for the bot.',
      'Charts that show it lose it.',
      'If it is published, it stays in the marketplace until it is unpublished there.',
    ]);
  });

  it('says what was published survives it', () => {
    expect(describeDeletion({ ...NOTHING, published: 2 })[1]).toBe(
      'It stays in the marketplace as v2 until it is unpublished there.',
    );
  });
});
