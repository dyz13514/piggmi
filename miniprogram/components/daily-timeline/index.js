Component({
  behaviors: [require('../../services/motion-behavior.js')],
  properties:{ items:Array, userId:String, actions:Boolean, busy:Boolean },
  methods:{
    onLike(event) { this.triggerEvent('like',{id:event.currentTarget.dataset.id}); },
    onOpen(event) { this.triggerEvent('open',{id:event.currentTarget.dataset.id}); },
    onCherish(event) { this.triggerEvent('cherish',{id:event.currentTarget.dataset.id}); },
    onPreview(event) { this.triggerEvent('preview',{id:event.currentTarget.dataset.id,path:event.currentTarget.dataset.path}); },
    onImageError(event) { this.triggerEvent('imageerror',{id:event.currentTarget.dataset.id,path:event.currentTarget.dataset.path}); }
  }
});
