import {spawn} from 'node:child_process';
import {projectRoot,pythonExecutable} from './config.mjs';
const child=spawn(pythonExecutable(),['backend/install_agent1.py'],{cwd:projectRoot,stdio:'inherit',windowsHide:true});
child.on('error',()=>{console.error('Python indisponível. Confira PYTHON_EXECUTABLE.');process.exitCode=1;});
child.on('exit',code=>{process.exitCode=code||0;});
