exports.runNvidiaVisionHandwritingOcr=async(image,questions)=>{
  global.__examVisionOcrCalls=(global.__examVisionOcrCalls||[]).concat([{image,questions}]);
  if(global.__examVisionOcrFail){return {usedVisionApi:false,provider:"nvidia-nim-vision",model:"mock",rawTranscript:"",answersByQuestionId:{},error:"synthetic unavailable", errorCode:"provider_unavailable", providerStatus:503};}
  return {usedVisionApi:true,provider:"nvidia-nim-vision",model:"mock",rawTranscript:"synthetic",answersByQuestionId:{q1:{questionId:"q1",text:"synthetic answer",ocrConfidence:.9}}};
};
