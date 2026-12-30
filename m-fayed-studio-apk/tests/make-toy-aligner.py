# Builds a SMALL random-weight ONNX model with the same I/O contract as parseh/aligner-ar
# (input_values [1,N] -> logits [1,T,51], frame 320, window 400). Used only to test plumbing.
# It is NOT the aligner model and says nothing about alignment accuracy.
import onnx, numpy as np, sys
from onnx import helper, TensorProto, numpy_helper
out_path = sys.argv[1] if len(sys.argv) > 1 else '/tmp/ortt/toy_aligner.onnx'
rng = np.random.default_rng(0)
W = (rng.standard_normal((51, 1, 400)) * 0.01).astype(np.float32)
inp = helper.make_tensor_value_info('input_values', TensorProto.FLOAT, ['batch', 'N'])
out = helper.make_tensor_value_info('logits', TensorProto.FLOAT, ['batch', 'T', 51])
nodes = [helper.make_node('Unsqueeze', ['input_values', 'ax1'], ['x3']),
         helper.make_node('Conv', ['x3', 'W'], ['c'], kernel_shape=[400], strides=[320], pads=[0, 0]),
         helper.make_node('Transpose', ['c'], ['logits'], perm=[0, 2, 1])]
inits = [numpy_helper.from_array(W, 'W'), numpy_helper.from_array(np.array([1], dtype=np.int64), 'ax1')]
g = helper.make_graph(nodes, 'toy_aligner', [inp], [out], inits)
m = helper.make_model(g, opset_imports=[helper.make_opsetid('', 13)]); m.ir_version = 8
onnx.checker.check_model(m); onnx.save(m, out_path); print('wrote', out_path)
