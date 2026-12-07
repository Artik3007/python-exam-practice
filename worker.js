// Несколько CDN: если один заблокирован, пробуем следующий
const CDNS = [
  'https://cdnjs.cloudflare.com/ajax/libs/pyodide/0.26.4/',
  'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/',
  'https://unpkg.com/pyodide@0.26.4/',
];
let indexURL = null;
for (const base of CDNS) {
  try { importScripts(base + 'pyodide.js'); indexURL = base; break; } catch (e) { /* следующий */ }
}

const HARNESS = `
import sys, io, builtins, traceback

def __run_one(code, stdin):
    it = iter(stdin.split('\\n'))
    def _input(prompt=''):
        try:
            return next(it)
        except StopIteration:
            raise EOFError('EOF when reading a line (ввод закончился, а программа ещё вызывает input())')
    out = io.StringIO()
    old = sys.stdout
    sys.stdout = out
    err = None
    try:
        exec(compile(code, '<ваш код>', 'exec'), {'input': _input, '__name__': '__main__', '__builtins__': builtins})
    except SystemExit:
        pass
    except BaseException as e:
        tb = e.__traceback__.tb_next if e.__traceback__ else None
        err = ''.join(traceback.format_exception(type(e), e, tb))
    finally:
        sys.stdout = old
    return [out.getvalue(), err]
`;

let pyReady = (async () => {
  if (!indexURL) throw new Error('ни один CDN с Pyodide не доступен');
  const py = await loadPyodide({ indexURL });
  py.runPython(HARNESS);
  return py;
})();

self.onmessage = async (ev) => {
  const { id, code, inputs } = ev.data;
  try {
    const py = await pyReady;
    const run = py.globals.get('__run_one');
    const results = [];
    for (const inp of inputs) {
      const r = run(code, inp);
      const [stdout, error] = r.toJs();
      r.destroy();
      results.push({ stdout, error });
    }
    run.destroy();
    self.postMessage({ id, results });
  } catch (e) {
    self.postMessage({ id, fatal: String(e) });
  }
};

pyReady.then(() => self.postMessage({ ready: true }), (e) => self.postMessage({ fatal: String(e) }));
