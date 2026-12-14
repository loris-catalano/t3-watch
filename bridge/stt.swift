// Trascrive sul Mac una registrazione dell'orologio, letta da stdin.
// stt          audio da stdin, una riga JSON {"text": …} su stdout
// stt prepara  controlla la lingua e scarica il modello di Apple se manca
import AVFoundation
import Foundation
import Speech

struct Failure: LocalizedError {
  let errorDescription: String?
  init(_ text: String) { errorDescription = text }
}

// Il file dell'orologio ripete [lunghezza u32 BE][4 byte][pacchetto Opus], 16 kHz mono.
// L'ultimo pacchetto può essere tronco: si tiene quello che c'è prima.
func decode(_ data: Data) throws -> AVAudioPCMBuffer {
  let b = [UInt8](data)
  var packets: [ArraySlice<UInt8>] = []
  var p = 0
  while p + 8 <= b.count {
    let n = Int(b[p]) << 24 | Int(b[p + 1]) << 16 | Int(b[p + 2]) << 8 | Int(b[p + 3])
    if n < 1 || n > 1500 || p + 8 + n > b.count { break }
    packets.append(b[(p + 8)..<(p + 8 + n)])
    p += 8 + n
  }
  guard let first = packets.first, let toc = first.first else { throw Failure("Nessun pacchetto Opus.") }
  // Durata del pacchetto: RFC 6716, sezione 3.1.
  let config = Int(toc >> 3)
  let ms = config < 12 ? [10.0, 20, 40, 60][config & 3] : config < 16 ? [10.0, 20][config & 1] : [2.5, 5, 10, 20][config & 3]
  let code = Int(toc & 3)
  let count = code == 3 ? Int(first.dropFirst().first ?? 1) & 63 : [1, 2, 2][code]
  let frames = UInt32(16 * ms) * UInt32(max(count, 1))
  var opus = AudioStreamBasicDescription(
    mSampleRate: 16000, mFormatID: kAudioFormatOpus, mFormatFlags: 0, mBytesPerPacket: 0,
    mFramesPerPacket: frames, mBytesPerFrame: 0, mChannelsPerFrame: 1, mBitsPerChannel: 0, mReserved: 0)
  guard let from = AVAudioFormat(streamDescription: &opus),
    let to = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true),
    let converter = AVAudioConverter(from: from, to: to),
    let out = AVAudioPCMBuffer(pcmFormat: to, frameCapacity: frames * UInt32(packets.count + 2))
  else { throw Failure("Decoder Opus non disponibile.") }
  var next = 0
  var problem: NSError?
  converter.convert(to: out, error: &problem) { _, status in
    if next >= packets.count { status.pointee = .endOfStream; return nil }
    let packet = packets[next]
    next += 1
    let buffer = AVAudioCompressedBuffer(format: from, packetCapacity: 1, maximumPacketSize: packet.count)
    packet.withUnsafeBytes { buffer.data.copyMemory(from: $0.baseAddress!, byteCount: packet.count) }
    buffer.byteLength = UInt32(packet.count)
    buffer.packetCount = 1
    buffer.packetDescriptions![0] = AudioStreamPacketDescription(
      mStartOffset: 0, mVariableFramesInPacket: 0, mDataByteSize: UInt32(packet.count))
    status.pointee = .haveData
    return buffer
  }
  if let problem { throw problem }
  return out
}

func convert(_ audio: AVAudioPCMBuffer, to format: AVAudioFormat) throws -> AVAudioPCMBuffer {
  if audio.format == format { return audio }
  let size = AVAudioFrameCount(Double(audio.frameLength) * format.sampleRate / audio.format.sampleRate) + 1024
  guard let converter = AVAudioConverter(from: audio.format, to: format),
    let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: size) else { throw Failure("Formato audio non valido.") }
  var done = false
  var problem: NSError?
  converter.convert(to: out, error: &problem) { _, status in
    if done { status.pointee = .endOfStream; return nil }
    done = true
    status.pointee = .haveData
    return audio
  }
  if let problem { throw problem }
  return out
}

// La prima lingua del Mac che Apple sa trascrivere.
func language() async throws -> Locale {
  let wanted = ProcessInfo.processInfo.environment["T3_WATCH_LANG"].map { [$0] } ?? Locale.preferredLanguages
  for name in wanted {
    if let found = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: name)) { return found }
  }
  throw Failure("Lingua non supportata: " + wanted.joined(separator: ", "))
}

func prepare() async throws -> String {
  let locale = try await language()
  let installed = await SpeechTranscriber.installedLocales.contains { $0.identifier(.bcp47) == locale.identifier(.bcp47) }
  if !installed {
    let module = SpeechTranscriber(locale: locale, preset: .transcription)
    try await AssetInventory.assetInstallationRequest(supporting: [module])?.downloadAndInstall()
  }
  return locale.identifier(.bcp47)
}

func transcribe(_ audio: AVAudioPCMBuffer) async throws -> String {
  let module = SpeechTranscriber(locale: try await language(), preset: .transcription)
  guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [module]) else {
    throw Failure("Modello vocale mancante.")
  }
  let analyzer = SpeechAnalyzer(modules: [module])
  let (input, feed) = AsyncStream.makeStream(of: AnalyzerInput.self)
  feed.yield(AnalyzerInput(buffer: try convert(audio, to: format)))
  feed.finish()
  async let text: String = {
    var all = ""
    for try await result in module.results where result.isFinal { all += String(result.text.characters) }
    return all
  }()
  if try await analyzer.analyzeSequence(input) != nil {
    try await analyzer.finalizeAndFinishThroughEndOfInput()
  } else {
    await analyzer.cancelAndFinishNow()
  }
  return try await text.trimmingCharacters(in: .whitespacesAndNewlines)
}

@main struct Main {
  static func main() async {
    do {
      if CommandLine.arguments.dropFirst().first == "prepara" { return print(try await prepare()) }
      let text = try await transcribe(decode(FileHandle.standardInput.readDataToEndOfFile()))
      print(String(decoding: try JSONEncoder().encode(["text": text]), as: UTF8.self))
    } catch {
      FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
      exit(1)
    }
  }
}
