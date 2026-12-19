/** Frases do fim dos vídeos de karaokê, onde não dá para pontuar (não há voz original separada). */
export const NO_SCORE_PHRASES: readonly string[] = [
  'Para essa música não consigo pontuar. Mas tenho certeza que foi uma apresentação digna de estádio lotado.',
  'Não deu para medir. Mas os vizinhos com certeza já deram a nota deles.',
  'Sem nota dessa vez. O júri ainda está se recuperando.',
  'Não consigo pontuar essa. Talvez seja melhor assim, para todo mundo.',
  'Nota? Impossível. Emoção? Transbordando. Afinação? Prefiro não comentar.',
  'Essa eu não sei pontuar, mas o Grammy já foi avisado.',
  'Sem pontuação. Mas a plateia imaginária pediu bis.',
  'Não consegui avaliar. O microfone pediu um tempo para pensar na vida.',
  'Fica sem nota, mas com a certeza de que ninguém vai esquecer isso tão cedo.',
  'Pontuar? Não. Mas já tem gravadora ligando.',
  'Não existe nota que faça justiça. Para o bem ou para o mal.',
  'Sem nota. O cantor original mandou dizer que está bem, obrigado.',
  'Essa não dá para pontuar. Mas o karaokê nunca mais será o mesmo.',
  'Sem pontuação hoje. O estádio lotado aplaude de pé (na sua imaginação).',
]

/** Sorteia uma frase, sem repetir a anterior. */
export function pickPhrase(previous: string | null = null, random: () => number = Math.random) {
  const options = NO_SCORE_PHRASES.filter((p) => p !== previous)
  return options[Math.floor(random() * options.length)] ?? NO_SCORE_PHRASES[0]!
}
