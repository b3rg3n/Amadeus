import { expect, it, vi } from 'vitest';
import { Desktop } from './desktop';

function fixture() {
  const signal = new AbortController().signal;
  const frame = {width:100,height:50,original:{width:200,height:100},png:'private',url:'data:image/jpeg;base64,AA'};
  const driver = {
    capture: vi.fn(async () => frame),
    click: vi.fn(async () => true),
  };
  const desktop = new Desktop(driver);
  return {driver, frame, signal, view: () => desktop.observe(signal),
    click: (x=99) => desktop.execute('screen_click', JSON.stringify({x,y:20}), signal)};
}

it('requires a fresh live frame for every click and maps scaled pixels', async () => {
  const {click, view, frame, signal, driver} = fixture();
  expect((await click()).error).toBeTruthy();
  const image = await view();
  expect(JSON.stringify(image)).toContain(frame.url);
  expect(JSON.stringify(image)).not.toContain(frame.png);
  expect((await click()).clicked).toBe(true);
  expect(driver.click).toHaveBeenCalledWith(frame,{x:199,y:41},signal);
  expect((await click()).error).toBeTruthy();
  expect(driver.click).toHaveBeenCalledTimes(1);
});

it('blocks points outside the frame', async () => {
  const {view,click,driver} = fixture();
  await view();
  expect((await click(100)).error).toBeTruthy();
  expect(driver.click).not.toHaveBeenCalled();
});

it('rejects a changed target and consumes the frame', async () => {
  const {view,click,driver} = fixture();
  await view();
  driver.click.mockResolvedValueOnce(false);
  expect((await click()).error).toBeTruthy();
  expect((await click()).error).toBeTruthy();
  expect(driver.click).toHaveBeenCalledTimes(1);
});

it('never captures or clicks after stop', async () => {
  const {driver} = fixture();
  const desktop = new Desktop(driver);
  const signal = AbortSignal.abort();
  await expect(desktop.observe(signal)).rejects.toThrow();
  await expect(desktop.execute('screen_click','{}',signal)).rejects.toThrow();
  expect(driver.capture).not.toHaveBeenCalled();
  expect(driver.click).not.toHaveBeenCalled();
});
