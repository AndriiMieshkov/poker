import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import PlayerSeat from './PlayerSeat.vue';
import PlayingCard from './PlayingCard.vue';

const player = (overrides = {}) => ({
  id: 'p1', name: 'Alice', stack: 1500, streetBet: 0, inHand: true, folded: false, allIn: false,
  lastAction: null, connected: true, isHost: false, cards: [null, null], ...overrides,
});

describe('PlayerSeat', () => {
  it('renders name, formatted stack and face-down cards for opponents', () => {
    const wrapper = mount(PlayerSeat, { props: { player: player() } });
    expect(wrapper.text()).toContain('Alice');
    expect(wrapper.text()).toContain((1500).toLocaleString());
    const cards = wrapper.findAllComponents(PlayingCard);
    expect(cards).toHaveLength(2);
    expect(cards[0].attributes('alt')).toBe('Face-down card');
  });

  it('marks my own seat', () => {
    const wrapper = mount(PlayerSeat, { props: { player: player({ cards: ['14S', '13S'] }), isMe: true } });
    expect(wrapper.text()).toContain('Alice (you)');
    expect(wrapper.findAll('img').map((i) => i.attributes('alt'))).toEqual(['A♠', 'K♠']);
  });

  it.each([
    [{ lastAction: { type: 'raise', amount: 60 } }, {}, 'Raise'],
    [{ allIn: true }, {}, 'All-in'],
    [{ inHand: false, stack: 0 }, {}, 'Busted'],
    [{ inHand: false }, {}, 'Next hand'],
    [{}, { winAmount: 300 }, 'Wins 300'],
  ])('shows the right badge for %o', (overrides, props, badge) => {
    const wrapper = mount(PlayerSeat, { props: { player: player(overrides), ...props } });
    expect(wrapper.find('.badge').text()).toBe(badge);
  });

  it('shows the dealer button, offline status and the acting highlight', () => {
    const wrapper = mount(PlayerSeat, {
      props: { player: player({ connected: false }), isDealer: true, isActor: true, deadline: Date.now() + 10_000 },
    });
    expect(wrapper.find('img.dealer').exists()).toBe(true);
    expect(wrapper.find('.dot').classes()).toContain('offline');
    expect(wrapper.classes()).toContain('acting');
    expect(wrapper.find('.timer').exists()).toBe(true);
  });
});
