import {spawn} from 'node:child_process';
import {agent1Runtime} from './agent1-runtime.mjs';
const runtime=agent1Runtime();
if(!runtime.ready){console.error('Instale o modelo com npm.cmd run install:agent1 ou configure os caminhos do servidor e do GGUF.');process.exitCode=1;}
else{
  console.log('Carregando o Bonsai local. O tempo de carregamento depende da memória disponível.');
  const child=spawn(runtime.executable,runtime.args,{stdio:'inherit',windowsHide:true});
  const stop=()=>child.kill();process.on('SIGINT',stop);process.on('SIGTERM',stop);
  child.on('error',()=>{console.error('Não foi possível executar o servidor local.');process.exitCode=1;});
  child.on('close',code=>{process.exitCode=code||0;process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);});
}
