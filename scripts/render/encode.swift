// Standalone macOS probe. Input: opaque numbered PNGs and 48 kHz mono or stereo PCM WAV.
import AVFoundation
import CoreGraphics
import ImageIO
import Accelerate
import Darwin

// One reusable input buffer. Short reads are normal on a pipe.
func readRGBA(_ source: inout [UInt8], into pixel: CVPixelBuffer, width: Int, height: Int, frame: Int, tagged: Bool) throws {
    // A repeat retains the preceding input bytes. Always create and append
    // the normal pixel buffer, including the original presentation time.
    var repeatFrame = false
    if tagged {
        var tag: UInt8 = 0
        var n: Int
        repeat { n = Darwin.read(STDIN_FILENO, &tag, 1) } while n < 0 && errno == EINTR
        guard n == 1 && (tag == 0 || (tag == 1 && frame > 0)) else { throw Failure("Invalid RGBA frame tag") }
        repeatFrame = tag == 1
    }
    try source.withUnsafeMutableBytes { bytes in
        var offset = repeatFrame ? bytes.count : 0
        while offset < bytes.count {
            let n = Darwin.read(STDIN_FILENO, bytes.baseAddress!.advanced(by: offset), bytes.count - offset)
            if n < 0 && errno == EINTR { continue }
            guard n > 0 else { throw Failure("Truncated RGBA frame \(frame) at \(offset)") }
            offset += n
        }
        var input = vImage_Buffer(data: bytes.baseAddress, height: vImagePixelCount(height),
                                  width: vImagePixelCount(width), rowBytes: width * 4)
        var output = vImage_Buffer(data: CVPixelBufferGetBaseAddress(pixel), height: input.height,
                                   width: input.width, rowBytes: CVPixelBufferGetBytesPerRow(pixel))
        let result = vImagePermuteChannels_ARGB8888(&input, &output, [2,1,0,3], vImage_Flags(kvImageNoFlags))
        guard result == kvImageNoError else { throw Failure("RGBA conversion \(result)") }
    }
}

struct Failure: Error, CustomStringConvertible {
    let description: String
    init(_ message: String) { description = message }
}
func encode(_ dir: URL, _ output: URL, _ width: Int, _ height: Int, _ count: Int, _ fps: Double, stream: Bool, tagged: Bool) async throws {
    // Keep presentation timestamps on a rational frame grid.
    let unit: Int64 = fps == fps.rounded() ? 1 : 1_000_000
    let scale = Int32((fps * Double(unit)).rounded())
    var rgba = [UInt8](repeating: 0, count: stream ? width * height * 4 : 0)
    let writer = try AVAssetWriter(outputURL: output, fileType: .mp4)
    let video = AVAssetWriterInput(mediaType: .video, outputSettings: [
        AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height,
        AVVideoColorPropertiesKey: [
            AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
            AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
            AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2
        ],
        AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: max(width * height * 6, 1500000),
                                          AVVideoAllowFrameReorderingKey: false]
    ])
    let adapter = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: video,
        sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String:width, kCVPixelBufferHeightKey as String:height])
    let audioURL = dir.appendingPathComponent("audio.wav")
    let format = try AVAudioFile(forReading: audioURL).fileFormat
    let channels = Int(format.channelCount)
    guard (1...2).contains(channels), format.sampleRate == 48000 else { throw Failure("Unsupported PCM") }
    let audio = AVAssetWriterInput(mediaType: .audio, outputSettings: [
        AVFormatIDKey:kAudioFormatMPEG4AAC, AVSampleRateKey:48000,
        AVNumberOfChannelsKey:channels, AVEncoderBitRateKey:channels == 2 ? 192000 : 128000
    ])
    let asset = AVURLAsset(url: audioURL)
    guard let track = try await asset.loadTracks(withMediaType: .audio).first else { throw Failure("No PCM audio") }
    let reader = try AVAssetReader(asset: asset)
    let pcm = AVAssetReaderTrackOutput(track: track, outputSettings: [AVFormatIDKey:kAudioFormatLinearPCM])
    guard reader.canAdd(pcm) else { throw Failure("Cannot read PCM input at 48000 Hz") }
    reader.add(pcm)
    video.mediaTimeScale = scale
    guard writer.canAdd(video) else { throw Failure("Cannot attach H.264 track (\(width)×\(height), \(fps) fps)") }
    writer.add(video)
    guard writer.canAdd(audio) else { throw Failure("Cannot attach AAC track (\(channels) channels, 48000 Hz)") }
    writer.add(audio)
    guard writer.startWriting(), reader.startReading() else { throw writer.error ?? reader.error ?? Failure("start") }
    writer.startSession(atSourceTime: .zero)
    guard let pool = adapter.pixelBufferPool, let space = CGColorSpace(name: CGColorSpace.sRGB) else {
        throw Failure("No pixel buffers")
    }
    var i = 0, audioDone = false
    var lastProgress = Date()
    while i < count || !audioDone {
        var advanced = false
        if !audioDone && audio.isReadyForMoreMediaData {
            if let sample = pcm.copyNextSampleBuffer() {
                guard audio.append(sample) else { throw writer.error ?? Failure("audio") }
            } else {
                guard reader.status == .completed else { throw reader.error ?? Failure("read audio") }
                audio.markAsFinished()
                audioDone = true
            }
            advanced = true
        }
        if i < count && video.isReadyForMoreMediaData {
            try autoreleasepool {
                var buffer: CVPixelBuffer?
                guard CVPixelBufferPoolCreatePixelBuffer(nil,pool,&buffer) == kCVReturnSuccess, let pixel = buffer
                else { throw Failure("Invalid frame \(i)") }
                guard CVPixelBufferLockBaseAddress(pixel, []) == kCVReturnSuccess else { throw Failure("Pixel lock") }
                if stream {
                    defer { CVPixelBufferUnlockBaseAddress(pixel, []) }
                    try readRGBA(&rgba, into: pixel, width: width, height: height, frame: i, tagged: tagged)
                } else {
                    defer { CVPixelBufferUnlockBaseAddress(pixel, []) }
                    let url = dir.appendingPathComponent(String(format:"%04d.png",i))
                    guard let src = CGImageSourceCreateWithURL(url as CFURL,nil),
                          let img = CGImageSourceCreateImageAtIndex(src,0,nil), img.width == width, img.height == height
                    else { throw Failure("Invalid frame \(i)") }
                    guard let ctx = CGContext(data: CVPixelBufferGetBaseAddress(pixel), width: width, height: height,
                        bitsPerComponent:8, bytesPerRow:CVPixelBufferGetBytesPerRow(pixel), space:space,
                        bitmapInfo:CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue)
                    else { throw Failure("CGContext") }
                    ctx.draw(img,in:CGRect(x:0,y:0,width:width,height:height))
                }
                guard adapter.append(pixel,withPresentationTime: CMTime(value:Int64(i) * unit,timescale:scale)) else {
                    throw writer.error ?? Failure("video \(i)")
                }
            }
            i += 1
            if i == count { video.markAsFinished() }
            advanced = true
        }
        if writer.status == .failed { throw writer.error ?? Failure("write") }
        if advanced { lastProgress = Date() }
        else if Date().timeIntervalSince(lastProgress) > 20 { throw Failure("Encoder stalled") }
        else { try await Task.sleep(nanoseconds:1_000_000) }
    }
    writer.endSession(atSourceTime:CMTime(value:Int64(count) * unit,timescale:scale))
    await writer.finishWriting()
    guard writer.status == .completed else {
        throw writer.error ?? Failure("finish")
    }
}

// Verify both tracks in the finished file, including the number of compressed
// video samples. This path also works in an app with no developer tools.
func inspect(_ url: URL) async throws {
    let asset = AVURLAsset(url:url)
    guard let video = try await asset.loadTracks(withMediaType:.video).first,
          let sound = try await asset.loadTracks(withMediaType:.audio).first,
          let vf = try await video.load(.formatDescriptions).first,
          let af = try await sound.load(.formatDescriptions).first,
          let audio = CMAudioFormatDescriptionGetStreamBasicDescription(af)?.pointee,
          CMFormatDescriptionGetMediaSubType(vf) == kCMVideoCodecType_H264,
          audio.mFormatID == kAudioFormatMPEG4AAC else { throw Failure("Invalid H.264 or AAC output") }
    let dimensions = CMVideoFormatDescriptionGetDimensions(vf)
    let matrix = CMFormatDescriptionGetExtension(vf, extensionKey:kCMFormatDescriptionExtension_YCbCrMatrix) as? String
    guard matrix == kCMFormatDescriptionYCbCrMatrix_ITU_R_709_2 as String else {throw Failure("Expected BT.709")}
    let reader = try AVAssetReader(asset:asset)
    let samples = AVAssetReaderTrackOutput(track:video,outputSettings:nil)
    samples.alwaysCopiesSampleData = false
    guard reader.canAdd(samples) else {throw Failure("Cannot read encoded samples")}
    reader.add(samples)
    guard reader.startReading() else {throw reader.error ?? Failure("Could not open video track")}
    var frames = 0
    while let sample = samples.copyNextSampleBuffer() { frames += CMSampleBufferGetNumSamples(sample) }
    guard reader.status == .completed else {throw reader.error ?? Failure("Video track was truncated")}
    let (fps, videoTime) = try await video.load(.nominalFrameRate,.timeRange)
    let audioTime = try await sound.load(.timeRange)
    let picture: [String:Any] = ["codec_name":"h264","codec_type":"video","width":dimensions.width,"height":dimensions.height,
        "nb_frames":frames,"avg_frame_rate":fps == fps.rounded() ? "\(Int(fps))/1" : "\(Int((Double(fps)*1000000).rounded()))/1000000","color_space":"bt709","duration":videoTime.duration.seconds]
    let track: [String:Any] = ["codec_name":"aac","codec_type":"audio","channels":audio.mChannelsPerFrame,
        "sample_rate":audio.mSampleRate,"duration":audioTime.duration.seconds]
    FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject:["streams":[picture,track]]))
}

let args = CommandLine.arguments
do {
    if args.count == 3 && args[1] == "--inspect" {
        try await inspect(URL(fileURLWithPath:args[2]))
        exit(0)
    }
    guard (args.count == 7 || (args.count == 8 && ["--rgba", "--rgba-tagged"].contains(args[7]))), let w = Int(args[3]), let h = Int(args[4]), let n = Int(args[5]),
          let fps = Double(args[6]), fps.isFinite, fps >= 1, fps <= 2000, min(w,h,n) > 0 else { throw Failure("dir output width height count fps") }
    try await encode(URL(fileURLWithPath:args[1]), URL(fileURLWithPath:args[2]), w,h,n,fps,stream: args.count == 8, tagged: args.last == "--rgba-tagged")
} catch {
    FileHandle.standardError.write(Data("\(error)\n".utf8))
    exit(1)
}
