import { expect, it, vi } from 'vitest';
import { Desktop } from './desktop';

function fixture() {
  const signal = new AbortController().signal;
  const frame = {width:100,height:50,original:{width:200,height:100},png:'private',url:'data:image/jpeg;base64,AA'};
  const driver = {
    capture: vi.fn(async () => frame),
    review: vi.fn(async () => true),
    click: vi.fn(async () => true),
  };
  const desktop = new Desktop('test', driver);
  return {driver, frame, signal, view: () => desktop.execute('screen_view','{}',signal),
    click: (x=99) => desktop.execute('screen_click', JSON.stringify({x,y:20}), signal)};
}

it('requires a fresh approved observation for every click and maps scaled pixels', async () => {
  const {click, view, frame, signal, driver} = fixture();
  expect((await click()).result.error).toBeTruthy();
  const {image,result} = await view();
  expect(JSON.stringify(image)).toContain(frame.url);
  expect(result).toEqual({width:100,height:50});
  expect((await click()).result.clicked).toBe(true);
  expect(driver.click).toHaveBeenCalledWith(frame,{x:199,y:41},signal);
  expect((await click()).result.error).toBeTruthy();
  expect(driver.click).toHaveBeenCalledTimes(1);
});

it('never sends a rejected frame and stops asking', async () => {
  const {view,driver} = fixture();
  driver.review.mockResolvedValueOnce(false);
  expect((await view()).image).toBeUndefined();
  expect((await view()).result.error).toBeTruthy();
  expect(driver.capture).toHaveBeenCalledTimes(1);
});

it('blocks points outside the frame', async () => {
  const {view,click,driver} = fixture();
  await view();
  expect((await click(100)).result.error).toBeTruthy();
  expect(driver.click).not.toHaveBeenCalled();
});

it('never clicks when the user rejects the marker', async () => {
  const {view,click,driver} = fixture();
  await view();
  driver.review.mockResolvedValueOnce(false);
  expect((await click()).result.status).toBe('rejected');
  expect(driver.click).not.toHaveBeenCalled();
});
