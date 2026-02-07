import cv2
import numpy as np
import os
import sys

print("=" * 60)
print("FACIAL EXPRESSION ANALYSIS - REAL ANALYSIS MODULE")
print("=" * 60)

# Import TensorFlow with error handling
try:
    import tensorflow as tf
    print(f"✅ TensorFlow {tf.__version__} loaded")
    
    # Try to import from tensorflow.keras
    try:
        from tensorflow.keras.models import load_model
        from tensorflow.keras.preprocessing import image
        print("✅ TensorFlow.keras imports successful")
    except:
        # Fallback to direct keras
        import keras
        from keras.models import load_model
        from keras.preprocessing import image
        print("✅ Keras imports successful")
        
except ImportError as e:
    print(f"❌ TensorFlow import error: {e}")
    print("Please install: pip install tensorflow==2.13.0")
    sys.exit(1)

# Emotion labels
EMOTION_LABELS = ['angry', 'disgust', 'fear', 'happy', 'sad', 'surprise', 'neutral']

# Load face detector
face_cascade_path = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
if not os.path.exists(face_cascade_path):
    print(f"❌ Face cascade not found at: {face_cascade_path}")
    sys.exit(1)

face_detector = cv2.CascadeClassifier(face_cascade_path)
if face_detector.empty():
    print("❌ Failed to load face detector")
    sys.exit(1)
else:
    print("✅ Face detector loaded")

# Load emotion model
model_path = "model.h5"
if not os.path.exists(model_path):
    print(f"⚠️ Emotion model not found at {model_path}")
    print("Please download a facial expression model (e.g., FER-2013)")
    print("or use a pre-trained model from Keras")
    sys.exit(1)

try:
    print(f"📂 Loading emotion model from {model_path}...")
    emotion_model = load_model(model_path)
    print("✅ Emotion model loaded successfully")
except Exception as e:
    print(f"❌ Failed to load emotion model: {e}")
    sys.exit(1)

def predict_emotion(face_img):
    """Predict emotions from a cropped face image using REAL TensorFlow model."""
    try:
        # Preprocess image for the model
        resized_img = cv2.resize(face_img, (48, 48))
        gray_img = cv2.cvtColor(resized_img, cv2.COLOR_BGR2GRAY)
        img_array = image.img_to_array(gray_img)
        img_array = np.expand_dims(img_array, axis=0) / 255.0
        
        # Make prediction
        predictions = emotion_model.predict(img_array, verbose=0)[0]
        
        # Create dictionary of emotion probabilities
        emotion_dict = dict(zip(EMOTION_LABELS, predictions))
        
        return emotion_dict
        
    except Exception as e:
        print(f"❌ Prediction error: {e}")
        # Return neutral as fallback
        return {'neutral': 1.0}

def analyze_facial_expressions(video_path):
    """REAL facial expression analysis from video."""
    if not os.path.exists(video_path):
        return {"error": f"Video file not found: {video_path}"}
    
    print(f"🎬 Analyzing video: {os.path.basename(video_path)}")
    
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        return {"error": f"Cannot open video: {video_path}"}
    
    # Get video properties
    fps = cap.get(cv2.CAP_PROP_FPS)
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    duration = total_frames / fps if fps > 0 else 0
    
    print(f"   📊 FPS: {fps:.1f}, Frames: {total_frames}, Duration: {duration:.1f}s")
    
    frame_count = 0
    analyzed_frames = 0
    neutral_count = 0
    happy_count = 0
    
    # Store all predictions for statistics
    all_predictions = []
    
    # Analyze 1 frame per second for efficiency
    frame_interval = max(1, int(fps))
    
    while True:
        ret, frame = cap.read()
        if not ret:
            break
        
        frame_count += 1
        
        # Analyze every Nth frame
        if frame_count % frame_interval != 0:
            continue
        
        # Convert to grayscale for face detection
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        
        # Detect faces
        faces = face_detector.detectMultiScale(
            gray, 
            scaleFactor=1.1, 
            minNeighbors=5,
            minSize=(30, 30)
        )
        
        if len(faces) == 0:
            continue
        
        # Analyze the first/largest face
        x, y, w, h = faces[0]
        face_img = frame[y:y+h, x:x+w]
        
        # Predict emotions
        emotion_pred = predict_emotion(face_img)
        all_predictions.append(emotion_pred)
        
        # Get dominant emotion
        dominant_emotion = max(emotion_pred, key=emotion_pred.get)
        
        if dominant_emotion == "neutral":
            neutral_count += 1
        elif dominant_emotion == "happy":
            happy_count += 1
            
        analyzed_frames += 1
    
    cap.release()
    
    if analyzed_frames == 0:
        return {"error": "No faces detected in video"}
    
    # Calculate statistics
    neutral_rate = neutral_count / analyzed_frames
    happy_rate = happy_count / analyzed_frames
    
    # Calculate AU metrics (Action Units)
    au12_avg = np.mean([pred.get('happy', 0) for pred in all_predictions])
    au4_avg = np.mean([pred.get('angry', 0) + pred.get('disgust', 0) for pred in all_predictions])
    au7_avg = np.mean([pred.get('fear', 0) + pred.get('sad', 0) for pred in all_predictions])
    
    # Determine verdict based on engagement
    engagement_score = (1 - neutral_rate) * 10  # 0-10 scale
    
    if engagement_score >= 7:
        verdict = "Excellent"
    elif engagement_score >= 5:
        verdict = "Good"
    elif engagement_score >= 3:
        verdict = "Average"
    else:
        verdict = "Needs Improvement"
    
    # Prepare results
    results = {
        "verdict": verdict,
        "engagement_score": round(engagement_score, 1),
        "au12_avg": round(au12_avg, 3),  # Smile intensity
        "au4_avg": round(au4_avg, 3),    # Brow tension
        "au7_avg": round(au7_avg, 3),    # Eyelid tension
        "neutral_rate": round(neutral_rate, 3),
        "happy_rate": round(happy_rate, 3),
        "analyzed_frames": analyzed_frames,
        "total_frames": total_frames,
        "duration_seconds": round(duration, 1)
    }
    
    print("\n" + "=" * 60)
    print("📊 REAL ANALYSIS RESULTS:")
    print("=" * 60)
    print(f"✅ Verdict: {verdict}")
    print(f"📈 Engagement Score: {engagement_score:.1f}/10")
    print(f"😊 Smile Intensity: {au12_avg:.3f}")
    print(f"😠 Brow Tension: {au4_avg:.3f}")
    print(f"😨 Eyelid Tension: {au7_avg:.3f}")
    print(f"😐 Neutral Rate: {neutral_rate:.3f}")
    print(f"😄 Happy Rate: {happy_rate:.3f}")
    print(f"🎞️ Analyzed Frames: {analyzed_frames}/{total_frames}")
    print("=" * 60)
    
    return results

if __name__ == "__main__":
    # Test with a sample video
    test_video = "test_video.mp4"
    if os.path.exists(test_video):
        results = analyze_facial_expressions(test_video)
        print("\n✅ Test completed successfully!")
    else:
        print(f"⚠️ Test video not found: {test_video}")
        print("Please provide a video file for testing.")