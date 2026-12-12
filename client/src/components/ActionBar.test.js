import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import ActionBar from './ActionBar.vue';

const facingBet = { fold: true, check: false, call: 40, raise: { min: 100, max: 1000 } };
const canCheck = { fold: true, check: true, call: 0, raise: { min: 20, max: 1000 } };

const mountBar = (props) => mount(ActionBar, { props: { pot: 100, currentBet: 60, ...props } });
const button = (wrapper, text) => wrapper.findAll('button').find((b) => b.text().startsWith(text));

describe('ActionBar', () => {
  it('shows the waiting text when it is not my turn', () => {
    const wrapper = mountBar({ legal: null, waitingText: 'Waiting for Bob…' });
    expect(wrapper.text()).toContain('Waiting for Bob…');
    expect(wrapper.findAll('button')).toHaveLength(0);
  });

  it('offers Call with the amount when facing a bet, never Check', () => {
    const wrapper = mountBar({ legal: facingBet });
    expect(button(wrapper, 'Call').text()).toBe('Call 40');
    expect(button(wrapper, 'Check')).toBeUndefined();
  });

  it('offers Check and a Bet button when nobody has bet', () => {
    const wrapper = mountBar({ legal: canCheck, currentBet: 0 });
    expect(button(wrapper, 'Check')).toBeDefined();
    expect(button(wrapper, 'Bet').text()).toBe('Bet 20');
  });

  it('emits fold / call intents', async () => {
    const wrapper = mountBar({ legal: facingBet });
    await button(wrapper, 'Fold').trigger('click');
    await button(wrapper, 'Call').trigger('click');
    expect(wrapper.emitted('act')).toEqual([['fold'], ['call']]);
  });

  it('starts the slider at the minimum raise and emits the chosen amount', async () => {
    const wrapper = mountBar({ legal: facingBet });
    const slider = wrapper.find('input[type="range"]');
    expect(slider.element.value).toBe('100');
    await slider.setValue('250');
    await button(wrapper, 'Raise to').trigger('click');
    expect(wrapper.emitted('act')).toEqual([['raise', 250]]);
  });

  it('turns a maximum raise into an all-in', async () => {
    const wrapper = mountBar({ legal: facingBet });
    await button(wrapper, 'Max').trigger('click');
    expect(button(wrapper, 'All-in')).toBeDefined();
    await button(wrapper, 'All-in').trigger('click');
    expect(wrapper.emitted('act')).toEqual([['allIn']]);
  });

  it('computes a pot-sized raise from the pot after calling', async () => {
    // pot 100 + call 40 = 140 → raise to currentBet 60 + 140 = 200
    const wrapper = mountBar({ legal: facingBet });
    await button(wrapper, 'Pot').trigger('click');
    expect(button(wrapper, 'Raise to').text()).toBe('Raise to 200');
  });

  it('hides raise controls when raising is impossible', () => {
    const wrapper = mountBar({ legal: { ...facingBet, raise: null } });
    expect(wrapper.find('input[type="range"]').exists()).toBe(false);
  });
});
