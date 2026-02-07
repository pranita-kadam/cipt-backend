import os
import subprocess
import numpy as np
import scipy.io.wavfile as wav
import speech_recognition as sr
import math

def extract_audio(video_path, audio_path):
    """Extract audio from video using ffmpeg"""
    try:
        command = [
            "ffmpeg", "-i", video_path, 
            "-vn", "-acodec", "pcm_s16le", "-ar", "44100", "-ac", "1", 
            audio_path, "-y"
        ]
        subprocess.run(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
        return True
    except Exception as e:
        print(f"Error extracting audio: {e}")
        return False

def analyze_audio_content(video_path):
    """
    Analyze audio from video to get voice and language metrics.
    Returns a dictionary with 'voice' and 'language' results.
    """
    
    # Default result for failure/silence
    default_result = {
        "voice": {
            "score_100": 0, "score_10": 0, "verdict": "No Audio",
            "clarity": "None", "pace": "None", "volume": "Silent",
            "summary": "No audio detected in the video.",
            "recommendations": ["Ensure microphone is on", "Speak clearly"],
            "confidence": 0,
            "detailed_params": {}
        },
        "language": {
            "score_100": 0, "score_10": 0,
            "grammar_score": 0, "vocabulary_score": 0,
            "filler_words": 0, "sentence_structure": "None",
            "articulation": "None",
            "summary": "No speech detected.",
            "recommendations": ["Ensure you are speaking"],
            "confidence": 0
        }
    }

    if not os.path.exists(video_path):
        return default_result

    audio_path = video_path.replace(os.path.splitext(video_path)[1], ".wav")
    
    try:
        # 1. Extract Audio
        if not extract_audio(video_path, audio_path):
            return default_result

        # 2. Transcribe Audio
        recognizer = sr.Recognizer()
        transcription = ""
        try:
            with sr.AudioFile(audio_path) as source:
                audio_data = recognizer.record(source)
                try:
                    transcription = recognizer.recognize_google(audio_data)
                except sr.UnknownValueError:
                    transcription = "" # Unintelligible
                except sr.RequestError:
                    transcription = "Error connecting to speech service"
        except Exception as e:
            print(f"Speech recognition error: {e}")
            transcription = ""

        # 3. Analyze Audio Signal (Volume, Pitch, etc.)
        try:
            sample_rate, data = wav.read(audio_path)
            if data.dtype != np.int16:
                # Convert if necessary (simple normalization if needed, but ffmpeg output is robust)
                pass
                
            # Calculate RMS Energy (Volume)
            if len(data) == 0:
                 rms = 0
            else:
                 rms = np.sqrt(np.mean(data**2))
            
            # dBFS approximation (assuming 16-bit audio)
            if rms > 0:
                db_level = 20 * math.log10(rms / 32768)
            else:
                db_level = -96 # Silence
                
            # If essentially silent
            if db_level < -60 and not transcription:
                 return default_result

        except Exception as e:
            print(f"Signal analysis error: {e}")
            rms = 0
            db_level = -96

        # --- VOICE ANALYSIS ---
        # Volume Verdict
        if db_level > -15: volume_verdict = "Too Loud"
        elif db_level > -35: volume_verdict = "Perfect"
        elif db_level > -50: volume_verdict = "Appropriate"
        else: volume_verdict = "Too Soft"
        
        # Clarity/Pace based on transcription length vs duration
        # Estimate duration
        duration_sec = len(data) / sample_rate if sample_rate > 0 else 1
        word_count = len(transcription.split())
        wpm = (word_count / duration_sec) * 60
        
        if wpm < 100: pace = "Slow"
        elif wpm > 160: pace = "Fast"
        else: pace = "Optimal"
        
        # Simple Clarity Score based on successful transcription confidence (implied)
        # If we got text, it's decently clear.
        clarity_score = 100 if transcription else 40
        if volume_verdict == "Too Soft": clarity_score -= 20
        
        # Voice Score Calculation
        voice_score = 70 # Base
        if volume_verdict == "Perfect": voice_score += 15
        elif volume_verdict == "Appropriate": voice_score += 10
        elif volume_verdict == "Too Loud": voice_score -= 10
        else: voice_score -= 30 # Too soft
        
        if pace == "Optimal": voice_score += 15
        
        voice_score = max(0, min(100, voice_score))
        
        # --- LANGUAGE ANALYSIS ---
        # Filler words
        fillers = ['um', 'uh', 'like', 'you know', 'sort of', 'mean']
        filler_count = sum(transcription.lower().count(f) for f in fillers)
        
        # Vocabulary (Simple unique word ratio)
        words = transcription.lower().split()
        unique_words = set(words)
        vocab_ratio = len(unique_words) / len(words) if words else 0
        
        # Language Score
        lang_score = 70
        lang_score -= (filler_count * 2) # Penalize fillers
        if vocab_ratio > 0.6: lang_score += 10
        elif vocab_ratio > 0.4: lang_score += 5
        
        if len(words) > 50: lang_score += 10 # Good length
        elif len(words) < 10: lang_score -= 20 # Too short
        
        lang_score = max(0, min(100, lang_score))
        
        # --- Construct Results ---
        voice_result = {
            "score_100": round(voice_score, 1),
            "score_10": round(voice_score / 10, 1),
            "verdict": "Acceptable" if voice_score > 60 else "Needs Improvement",
            "clarity": "Good" if clarity_score > 70 else "Needs Improvement",
            "pace": pace,
            "volume": volume_verdict,
            "summary": f"Detected {len(words)} words. Volume is {volume_verdict.lower()}.",
            "recommendations": [],
            "confidence": 0.9,
            "detailed_params": {
                "avg_energy_db": round(db_level, 1),
                "avg_speech_rate_wpm": round(wpm, 1),
                "word_count": word_count
            }
        }
        
        language_result = {
            "score_100": round(lang_score, 1),
            "score_10": round(lang_score / 10, 1),
            "grammar_score": 8.0, # Placeholder/Default
            "vocabulary_score": round(min(10, vocab_ratio * 10 + 2), 1),
            "filler_words": filler_count,
            "sentence_structure": "Good" if len(words) > 20 else "Basic",
            "articulation": "Clear" if transcription else "Unclear",
            "summary": f"Detected speech with {filler_count} filler words.",
            "recommendations": ["Reduce filler words"] if filler_count > 2 else ["Expand vocabulary"],
            "confidence": 0.9,
            "transcription_snippet": transcription[:100] + "..." if len(transcription)>100 else transcription
        }
        
        return {"voice": voice_result, "language": language_result}
        
    except Exception as e:
        print(f"Audio analysis failed: {e}")
        return default_result
    finally:
        if os.path.exists(audio_path):
            try:
                os.unlink(audio_path)
            except:
                pass


if __name__ == "__main__":
    # Test
    pass
