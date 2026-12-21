import { describe, expect, it } from 'vitest';
import { HOUSE_BOT_PROFILES } from '../bots/roster';
import { censorBadWords, hasBadWords, isBadUsername } from './wordFilter';

describe('censorBadWords', () => {
  it('hides whole words, disguised ones too, and keeps the rest', () => {
    expect(censorBadWords('fuck you')).toBe('**** you');
    expect(censorBadWords('what the FUUUCK is that')).toBe('what the ****** is that');
    expect(censorBadWords('you are a b1tch')).toBe('you are a *****');
    expect(censorBadWords('fück')).toBe('****');
    expect(censorBadWords('motherfucker!')).toBe('************!');
    expect(censorBadWords('nice move, asshole')).toBe('nice move, *******');
  });

  it('keeps the spaces of a phrase and counts other-plane characters once', () => {
    expect(censorBadWords('just kill yourself')).toBe('just **** ********');
    expect(censorBadWords('😀 shit 😀')).toBe('😀 **** 😀');
  });

  it('knows Swedish, with or without å, ä and ö', () => {
    expect(censorBadWords('din fitta')).toBe('din *****');
    expect(censorBadWords('kärringfitta')).toBe('************');
    expect(censorBadWords('knulla dig')).toBe('****** dig');
    expect(censorBadWords('kukhuvud')).toBe('********');
    expect(censorBadWords('RÖVHÅL')).toBe('******');
    expect(censorBadWords('rovhal')).toBe('******');
    expect(censorBadWords('din hora')).toBe('din ****');
    expect(censorBadWords('ta livet av dig')).toBe('** ***** ** ***');
  });

  it('leaves everyday English alone', () => {
    for (const text of [
      'Good luck, have fun!',
      'gg wp',
      'Scunthorpe',
      'the assassin passed the class',
      'a horror of a blunder',
      'Dickens wrote that',
      'this fitting is profitable',
      'cockpit',
      'that was a hell of a game, damn',
    ]) {
      expect(censorBadWords(text)).toBe(text);
    }
  });

  it('leaves everyday Swedish alone', () => {
    for (const text of [
      'Spelet är slut, bra spelat!',
      'sex i rad räknas också',
      'slutspelet var jämnt',
      'ta en tit på pricken i mitten',
      'jag fick fem i rad',
      'facket och fackla',
      'han dyker upp ibland',
      'bra analys',
      'pussel',
      'kyss',
      'horisont',
      'negera',
      'titta här',
      'fagott',
      'skit också, jävla otur',
    ]) {
      expect(censorBadWords(text)).toBe(text);
    }
  });

  it('leaves the house bots’ chat lines unchanged', () => {
    for (const bot of HOUSE_BOT_PROFILES) {
      for (const line of [...bot.greetings, ...bot.farewells]) expect(censorBadWords(line)).toBe(line);
    }
  });
});

describe('hasBadWords', () => {
  it('finds a word anywhere in a longer text', () => {
    expect(hasBadWords('I like long ladders.\n\nAnd shit.')).toBe(true);
    expect(hasBadWords('I like long ladders.\n\nAnd ko.')).toBe(false);
  });
});

describe('isBadUsername', () => {
  it('refuses names with a bad word, joined or separated', () => {
    for (const name of ['fuckface', 'xXfuckXx', 'Big_Ass', 'big-ass', 'ass99', '69_ass', 'b1tch', 'kuk-lord', 'fittan', 'Knullaren']) {
      expect(isBadUsername(name), name).toBe(true);
    }
  });

  it('accepts ordinary names, the founders’ and the house bots’', () => {
    for (const name of ['superlemma', 'Kiiree', 'Classic99', 'Scunthorpe', 'assassin_7', 'PassMaster', 'sex_i_rad', 'Fanny', 'horror-fan', 'FuWei', 'p5fu3x']) {
      expect(isBadUsername(name), name).toBe(false);
    }
    for (const bot of HOUSE_BOT_PROFILES) expect(isBadUsername(bot.name), bot.name).toBe(false);
  });
});
