import {spawn} from 'node:child_process';
import {findFfmpeg} from './runtime.mjs';

export async function ffmpegProgress(args, onSeconds = () => {}) {
  await new Promise((resolve,reject) => {
    const child = spawn(findFfmpeg(), ['-nostdin','-v','error','-progress','pipe:1','-nostats',...args],
      {windowsHide:true,stdio:['ignore','pipe','pipe']});
    let diagnostics = '';
    let remainder = '';
    child.stderr.setEncoding('utf8').on('data',(chunk) => { diagnostics = (diagnostics + chunk).slice(-5000); });
    child.stdout.setEncoding('utf8').on('data',(chunk) => {
      const lines = (remainder + chunk).split(/\r?\n/);
      remainder = lines.pop() ?? '';
      for (const line of lines) {
        const match = /^out_time_us=(\d+)$/.exec(line);
        if (match) onSeconds(Number(match[1])/1000000);
      }
    });
    child.on('error',reject);
    child.on('close',(code) => code === 0 ? resolve() : reject(new Error(diagnostics.trim() || 'FFmpeg 退出代码 ' + code)));
  });
}

