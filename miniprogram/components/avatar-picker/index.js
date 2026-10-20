const { groups, avatars, isAvatarKind } = require('../../domain/avatars.js');
const { touch } = require('../../services/feedback.js');
Component({
  behaviors:[require('../../services/motion-behavior.js')],
  properties:{ selected:String, busy:Boolean },
  data:{ groups, expanded:false, selectedName:'' },
  observers:{ selected(value){
    const item=avatars.find(item=>item.id===value);
    this.setData({selectedName:item ? item.name : '',expanded:false});
  } },
  methods:{
    onToggle(){if(!this.properties.busy){this.setData({expanded:!this.data.expanded});touch(wx);}},
    onSelect(event){
      const kind=event.currentTarget.dataset.kind;
      if(this.properties.busy || !isAvatarKind(kind))return;
      if(kind===this.properties.selected){this.setData({expanded:false});return;}
      this.triggerEvent('select',{kind});
    }
  }
});
