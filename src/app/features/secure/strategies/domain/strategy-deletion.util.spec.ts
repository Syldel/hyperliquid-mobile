import { describeDeletion } from './strategy-deletion.util';

describe('describeDeletion', () => {
  it('says a strategy of the account leaves the other devices too', () => {
    expect(describeDeletion({ onAccount: true, pairs: [], charts: [] })).toEqual([
      'It is deleted from your account and your other devices too. This cannot be undone.',
    ]);
  });

  it('says a strategy that was never sent is only here', () => {
    expect(describeDeletion({ onAccount: false, pairs: [], charts: [] })).toEqual([
      'It is only on this device. This cannot be undone.',
    ]);
  });

  // La crainte devant « Delete » quand le bot tourne : une paire garde sa copie.
  it('names the pairs made from it, and says the bot is not affected', () => {
    const lines = describeDeletion({ onAccount: true, pairs: ['ETH', 'xyz:BRENTOIL'], charts: [] });
    expect(lines[1]).toBe(
      'Bot pairs made from it (ETH, xyz:BRENTOIL) keep their own copy: nothing changes for the bot.',
    );
  });

  it('names the charts that lose it', () => {
    const lines = describeDeletion({ onAccount: true, pairs: [], charts: ['BTC', 'xyz:BRENTOIL'] });
    expect(lines[1]).toBe('Charts that lose it: BTC, xyz:BRENTOIL.');
  });

  // Inconnu n'est pas « aucun » : se taire ferait croire qu'aucune paire n'en vient.
  it('stays true without naming what it could not read', () => {
    expect(describeDeletion({ onAccount: true, pairs: null, charts: null }).slice(1)).toEqual([
      'Bot pairs made from it keep their own copy: nothing changes for the bot.',
      'Charts that show it lose it.',
    ]);
  });
});
