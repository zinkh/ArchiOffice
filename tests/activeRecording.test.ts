import { afterEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ put: vi.fn(), snapshot: null as null | ((segments: Blob[]) => void) }));
vi.mock('../src/lib/meetingRecordingDrafts', () => ({ recordingDrafts: { put: mocks.put, get: vi.fn() } }));
vi.mock('../src/lib/meetingRecorder', () => ({
  MeetingRecorder: class {
    constructor(snapshot: (segments: Blob[]) => void, private stopped: () => void) { mocks.snapshot = snapshot; }
    async start() {}
    stop() { this.stopped(); }
  },
}));
import { attachRecordingSink, flushRecordingWrites, recordedSegments, startRecording, stopRecording } from '../src/lib/activeRecording';

const base = (key: string) => ({ key, segments: [], transcripts: [], transcript: '', notes: '', insertionId: 'id' });
afterEach(() => { stopRecording(); mocks.put.mockReset(); });

it('saves the audio itself while no panel is displayed, and hands over to a panel that returns', async () => {
  mocks.put.mockResolvedValue(undefined);
  await startRecording('k', base('k'));
  const audio = [new Blob(['a'])];
  mocks.snapshot!(audio);
  await flushRecordingWrites();
  expect(mocks.put).toHaveBeenCalledWith(expect.objectContaining({ key: 'k', segments: audio }));

  const received = vi.fn();
  const detach = attachRecordingSink({ onSnapshot: received });
  expect(received).toHaveBeenCalledWith(audio);
  mocks.put.mockClear();
  mocks.snapshot!([...audio, new Blob(['b'])]);
  expect(mocks.put).not.toHaveBeenCalled();
  expect(received).toHaveBeenCalledTimes(2);
  detach();
  expect(recordedSegments('k')).toHaveLength(2);
});

it('refuses a second recording while one is running', async () => {
  await startRecording('k', base('k'));
  await expect(startRecording('other', base('other'))).rejects.toThrow('autre réunion');
});
