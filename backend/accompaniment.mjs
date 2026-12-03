export const dimensionNames = ['Exaustão','Distanciamento Mental','Prejuízo Cognitivo','Prejuízo Emocional'];
const normalize = text => String(text).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim().replace(/\s+/g,' ');
const validScore = score => Number.isFinite(score) && score>=1 && score<=5;
export function assessmentState(db,row) {
  const answers=db.prepare('SELECT Pilar,Pergunta,Resposta,Nota FROM Respostas WHERE IdAvaliacao=?').all(row.IdAvaliacao);
  const answered=dimensionNames.reduce((sum,name) => {
    const unique=new Set(answers.filter(a=>normalize(a.Pilar)===normalize(name)&&String(a.Resposta).trim()&&Number.isInteger(a.Nota)&&validScore(a.Nota)&&String(a.Pergunta).trim()).map(a=>normalize(a.Pergunta)));
    return sum+Math.min(3,unique.size);
  },0);
  const missing=Math.max(12-answered,Math.min(12,Math.max(0,row.ItensFaltantes||0)));
  let scores={};try{scores=JSON.parse(row.ScorePilaresJSON||'{}');}catch{}
  if(!scores||typeof scores!=='object'||Array.isArray(scores))scores={};
  const pillars=Object.fromEntries(dimensionNames.map(name=>{
    const entry=Object.entries(scores).find(([key])=>normalize(key)===normalize(name))?.[1];
    const value=typeof entry==='object'?entry?.score:entry;
    return [name,{score:validScore(value)?value:null}];
  }));
  const complete=missing===0;
  return {id:row.IdAvaliacao,data:row.Data,itens_respondidos:12-missing,itens_faltantes:missing,total_itens:12,completa:complete,
    pronta:complete&&validScore(row.ScoreGeral)&&Object.values(pillars).every(p=>p.score!==null),
    score_geral:complete&&validScore(row.ScoreGeral)?row.ScoreGeral:null,
    pilares:complete?pillars:Object.fromEntries(dimensionNames.map(name=>[name,{score:null}]))};
}

export function userAssessments(db,userId) {
  return db.prepare('SELECT * FROM Avaliacao WHERE IdUsuario=? ORDER BY Data,IdAvaliacao').all(userId).map(row=>assessmentState(db,row));
}
