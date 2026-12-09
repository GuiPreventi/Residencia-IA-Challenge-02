import {test} from 'node:test';
import assert from 'node:assert/strict';
import {anonimizarTexto} from '../anonymize.mjs';

test('Lista troca pronomes, cargos e parentescos por [pessoa]',()=>{
  const casos={
    'Meu chefe [pessoa] me cobra muito':'[pessoa] me cobra muito',
    'Ela sempre reclama do meu trabalho':'[pessoa] sempre reclama do meu trabalho',
    'minha gestora não ajuda':'[pessoa] não ajuda',
    'Às vezes discuto com o pai dela':'Às vezes discuto com [pessoa]',
    'O [pessoa] da contabilidade me irrita':'[pessoa] da contabilidade me irrita',
    'Você falou que seu chefe cobra. E agora?':'Você falou que [pessoa] cobra. E agora?',
  };
  for(const [entrada,esperado] of Object.entries(casos))assert.equal(anonimizarTexto(entrada),esperado,entrada);
});

test('Lista não altera respostas sem pronomes nem cargos',()=>{
  for(const texto of ['Algumas vezes fico exausto no trabalho','Sempre, todo dia','Preciso deixar clara a ideia','O pessoal do RH some','No pilar Exaustão o Agente perguntou de novo'])
    assert.equal(anonimizarTexto(texto),texto,texto);
  assert.equal(anonimizarTexto(null),null);
});
