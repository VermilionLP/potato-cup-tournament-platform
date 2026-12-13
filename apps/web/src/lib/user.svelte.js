import { browser } from '$app/environment';

class UserState {
  id = $state('');
  playerKey = $state('');
  qqGroup = $state('');

  constructor() {
    if (browser) {
      this.id = localStorage.getItem('suck_player_id') || '';
      this.playerKey = localStorage.getItem('suck_player_key') || '';
      this.qqGroup = localStorage.getItem('suck_qq_group') || '';
    }
  }

  setId(newId) {
    this.id = newId;
    if (browser) {
      if (newId) {
        localStorage.setItem('suck_player_id', newId);
      } else {
        localStorage.removeItem('suck_player_id');
      }
    }
  }

  /**
   * A rename replaces the id, so a device still holding the old one would show a
   * name nobody answers to. Follow the alias server-side and adopt the new id.
   */
  setPlayerKey(key) {
    this.playerKey = key || '';
    if (!browser) return;
    if (key) localStorage.setItem('suck_player_key', key);
    else localStorage.removeItem('suck_player_key');
  }

  /**
   * Ask the server who this device is. The key is the identity, the id is the name,
   * so a rename changes `id` here without touching the login.
   */
  async whoami() {
    if (!browser || !this.playerKey) return;
    try {
      const res = await fetch('/api/session/whoami', {
        headers: { 'x-player-key': encodeURIComponent(this.playerKey) },
      });
      if (!res.ok) return;
      const data = await res.json();
      const player = data?.player;
      if (!player) {
        // The key no longer maps to anyone: forget it rather than lying about it.
        this.setPlayerKey('');
        return;
      }
      if (player.id && player.id !== this.id) this.setId(player.id);
    } catch (_) {
      // Offline must not break the identity the user already has.
    }
  }

  setQQGroup(newQQGroup) {
    this.qqGroup = newQQGroup;
    if (browser) {
      if (newQQGroup) {
        localStorage.setItem('suck_qq_group', newQQGroup);
      } else {
        localStorage.removeItem('suck_qq_group');
      }
    }
  }
}

export const userState = new UserState();
